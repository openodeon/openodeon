plugins {
    alias(libs.plugins.android.application) apply false
    alias(libs.plugins.android.library) apply false
    alias(libs.plugins.kotlin.compose) apply false
    alias(libs.plugins.kotlin.serialization) apply false
    alias(libs.plugins.roborazzi) apply false
    alias(libs.plugins.detekt) apply false
}

// Static analysis (detekt.yml): `./gradlew detektDebug` reads the main sources of every module that
// applies the plugin. detekt resolves types without the compiler's plugins and without the Java
// sources, so each task also gets what the variant's compilation wrote: BuildConfig, and the
// serializers of ../generated, which is left out of the sources it reads, as the core's bindings
// are when they are sources (-PcoreBindings, app/build.gradle.kts). An explicit
// `X.serializer()` of a class in the sources it does read stays unresolved: write `serializer<X>()`.
subprojects {
    plugins.withId("dev.detekt") {
        extensions.configure<dev.detekt.gradle.extensions.DetektExtension> {
            buildUponDefaultConfig = false
            config.setFrom(rootProject.file("detekt.yml"))
        }
        tasks.withType<dev.detekt.gradle.Detekt>().configureEach {
            val generated = listOfNotNull(
                rootProject.file("generated").path,
                providers.gradleProperty("coreBindings").orNull?.let { rootProject.file(it).path },
            )
            exclude { file -> generated.any { file.file.path.startsWith(it) } }
            val variant = name.removePrefix("detekt")
            if ("compile${variant}Kotlin" in tasks.names) {
                val kotlinc = tasks.named<org.jetbrains.kotlin.gradle.tasks.KotlinCompile>("compile${variant}Kotlin")
                libraries.from(kotlinc.map { it.libraries }, kotlinc.flatMap { it.destinationDirectory })
                libraries.from(tasks.named<JavaCompile>("compile${variant}JavaWithJavac").flatMap { it.destinationDirectory })
            }
        }
    }
}

// Roborazzi keeps a copy of the golden images under build/intermediates/roborazzi and writes it
// back over src/test/snapshots after the tests (finalizeTestRoborazzi<Variant>), so that a run
// Gradle did not need to repeat still leaves them there. It never drops an image from the copy:
// one deleted from the references would come back as an untracked file. So the copy first loses
// what the references no longer hold.
subprojects {
    plugins.withId("io.github.takahirom.roborazzi") {
        val kept = layout.buildDirectory.dir("intermediates/roborazzi")
        val references = layout.projectDirectory.dir("src/test/snapshots")
        tasks.matching { it.name.startsWith("finalizeTestRoborazzi") }.configureEach {
            doFirst {
                val copy = kept.get().asFile
                val held = references.asFile
                copy.walkBottomUp().filter { it.isFile && !held.resolve(it.relativeTo(copy)).exists() }.forEach { it.delete() }
            }
        }
    }
}
