// The open-source software an app of this project ships and the licenses it comes under:
// `openSourceLicenses` writes the module's build/licenses/open-source-licenses.json from its release
// runtime classpath and the core's Rust crates, which scripts/test.sh gates. Applied by app/ and scan/.

val repoRoot: File = rootProject.projectDir.resolve("../..").canonicalFile

/** The SPDX id of a license as a POM names it, or the name itself when the table does not know it. */
fun spdxOf(name: String, url: String): String {
    val n = name.lowercase()
    val u = url.lowercase()
    return when {
        "apache" in n && "2" in n || "apache.org/licenses/license-2.0" in u -> "Apache-2.0"
        n == "mit" || "mit license" in n || "opensource.org/licenses/mit" in u -> "MIT"
        "bsd" in n && ("2-clause" in n || "simplified" in n) || "bsd-2-clause" in u -> "BSD-2-Clause"
        "bsd" in n && ("3-clause" in n || "new" in n || "revised" in n) || "bsd-3-clause" in u -> "BSD-3-Clause"
        "lgpl" in n && "2.1" in n || "lgpl-2.1" in u -> "LGPL-2.1-or-later"
        "eclipse public license" in n && "2.0" in n -> "EPL-2.0"
        "mozilla public license" in n && "2.0" in n -> "MPL-2.0"
        else -> name
    }
}

/**
 * The open-source software the app ships: each module of the release
 * runtime classpath with the license its POM names (or its parent's), as JSON. The POMs are
 * resolved through detached configurations while the build is configured, so the configuration
 * cache keeps the result; no plugin. Several licenses in one POM are alternatives (JNA's).
 */
val gradleLicenses: Provider<String> = providers.provider {
    val modules = configurations.getByName("releaseRuntimeClasspath").incoming.resolutionResult.allComponents
        .mapNotNull { it.id as? ModuleComponentIdentifier }
        .distinctBy { it.displayName }
    fun pom(group: String, module: String, version: String): org.w3c.dom.Element? {
        val conf = configurations.detachedConfiguration(dependencies.create("$group:$module:$version@pom"))
        conf.isTransitive = false
        val file = conf.resolve().singleOrNull() ?: return null
        return javax.xml.parsers.DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(file).documentElement
    }
    fun org.w3c.dom.Element.child(name: String): org.w3c.dom.Element? =
        (0 until childNodes.length).map { childNodes.item(it) }.filterIsInstance<org.w3c.dom.Element>().firstOrNull { it.tagName == name }
    fun org.w3c.dom.Element.text(name: String): String = child(name)?.textContent?.trim().orEmpty()
    val items = modules.map { id ->
        var doc = pom(id.group, id.module, id.version)
        var url = ""
        var licenses = emptyList<String>()
        for (level in 0 until 4) {
            val d = doc ?: break
            if (url.isEmpty()) url = d.text("url")
            val list = d.child("licenses")?.getElementsByTagName("license")
            licenses = (0 until (list?.length ?: 0)).map { list!!.item(it) as org.w3c.dom.Element }
                .map { spdxOf(it.text("name"), it.text("url")) }.filter { it.isNotEmpty() }.distinct()
            if (licenses.isNotEmpty()) break
            // A POM without licenses takes its parent's.
            val parent = d.child("parent") ?: break
            doc = pom(parent.text("groupId"), parent.text("artifactId"), parent.text("version"))
        }
        mapOf(
            "name" to "${id.group}:${id.module}",
            "version" to id.version,
            "license" to licenses.joinToString(" OR "),
            "url" to url.ifEmpty { "https://central.sonatype.com/artifact/${id.group}/${id.module}/${id.version}" },
        )
    }
    groovy.json.JsonOutput.toJson(items)
}

/**
 * `build/licenses/open-source-licenses.json`, `{ items: [{ name, version, license, url }] }`
 * sorted by name: the Gradle modules and the core's Rust crates. Not part of the app;
 * scripts/test.sh runs it and gates the list with deny.toml's policy
 * (`scripts/licenses/licenses.ts gate`).
 */
abstract class OpenSourceLicensesTask : DefaultTask() {
    @get:Input abstract val gradleList: Property<String>

    @get:InputFile @get:PathSensitive(PathSensitivity.NONE)
    abstract val rustList: RegularFileProperty

    @get:OutputFile abstract val output: RegularFileProperty

    @TaskAction
    fun write() {
        @Suppress("UNCHECKED_CAST")
        val gradle = groovy.json.JsonSlurper().parseText(gradleList.get()) as List<Map<String, String>>
        @Suppress("UNCHECKED_CAST")
        val rust = (groovy.json.JsonSlurper().parse(rustList.get().asFile) as Map<String, List<Map<String, String>>>)["items"].orEmpty()
        val items = (gradle + rust).sortedWith(compareBy<Map<String, String>>({ it["name"] }, { it["version"] }))
            .map { linkedMapOf("name" to it["name"], "version" to it["version"], "license" to it["license"], "url" to it["url"]) }
        val json = groovy.json.JsonOutput.prettyPrint(groovy.json.JsonOutput.toJson(mapOf("items" to items)))
        output.get().asFile.writeText("$json\n")
    }
}

tasks.register<OpenSourceLicensesTask>("openSourceLicenses") {
    gradleList.set(gradleLicenses)
    rustList.set(repoRoot.resolve("crates/bindings-uniffi/licenses.json"))
    output.set(layout.buildDirectory.file("licenses/open-source-licenses.json"))
}
