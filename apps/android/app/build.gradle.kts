// Inputs outside this module:
// - ../generated (never edited by hand, `pnpm codegen`): kotlinx.serialization decoders from the
//   schema (Kotlin sources) and interface strings from packages/i18n/catalogs/app (res).
// - ../bundle (scripts/bundle-content.sh): the content a fresh install shows offline, packaged as
//   assets under bundle/.
// - apps/fonts: the families a theme can name, packaged as assets under fonts/.
// - crates/bindings-uniffi/build/android/OpenodeonCore.aar (build-aar.sh): the Rust core.
// - For unit tests, the core built for the host (`cargo build -p openodeon-bindings-uniffi`),
//   loaded by JNA from target/debug. scripts/test.sh runs them with -PcoreBindings=<dir>: the
//   core's Kotlin bindings as sources, generated from that host build, in place of the AAR, whose
//   Android libraries no unit test loads. An APK is never built that way.
// - crates/bindings-uniffi/licenses.json (scripts/licenses/licenses.ts): the core's Rust crates,
//   for the list of what the app ships (openSourceLicenses).
plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.roborazzi)
    alias(libs.plugins.detekt)
}

// -PodeonBuildDir=<dir>: this module builds there instead of build/, so a second build of the same
// sources (scripts/install-go.sh) leaves the first one's outputs alone.
providers.gradleProperty("odeonBuildDir").orNull?.let { layout.buildDirectory.set(layout.projectDirectory.dir(it)) }

val repoRoot: File = rootProject.projectDir.resolve("../..").canonicalFile
val coreAar: File = repoRoot.resolve("crates/bindings-uniffi/build/android/OpenodeonCore.aar")
val coreBindings: File? = providers.gradleProperty("coreBindings").orNull?.let(rootProject::file)
val hostCoreDir: File = (System.getenv("CARGO_TARGET_DIR")?.let(::File) ?: repoRoot.resolve("target")).resolve("debug")
val bundleDir: File = rootProject.projectDir.resolve("bundle")
val generatedDir: File = rootProject.projectDir.resolve("generated")

fun quoted(s: String) = "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"") + "\""

android {
    namespace = "com.openodeon.app"
    compileSdk = 37

    defaultConfig {
        applicationId = "com.openodeon.app"
        minSdk = 26
        targetSdk = 36
        versionCode = providers.gradleProperty("versionCode").get().toInt()
        versionName = providers.gradleProperty("versionName").get()
        // Development overrides of the bundle manifest's API URL and event id, e.g.
        // -PapiUrl=http://10.0.2.2:3000 -Pevent=5adb5d25-9de6-45f9-992c-8ec6772c2dd5 (the demo's
        // chanclachella). Empty: the manifest's.
        buildConfigField("String", "API_URL", quoted(providers.gradleProperty("apiUrl").getOrElse("")))
        buildConfigField("String", "EVENT", quoted(providers.gradleProperty("event").getOrElse("")))
        // Deep links `<scheme>://session/<id>`: the tenant's URL scheme (tenant.gradle). Empty: none.
        buildConfigField("String", "URL_SCHEME", quoted(""))
        // App links `https://<host><LINK_PATH>/session/<id>` (tenant.gradle): the hosts the
        // build claims, the canonical one first, and the path under them. Empty: none.
        buildConfigField("String[]", "LINK_HOSTS", "{}")
        buildConfigField("String", "LINK_PATH", quoted(""))
        // openodeon Go, the draft app opened from a link (go.gradle). False: an event's app.
        // The openodeon release the shell is built from (tenant.gradle). Empty: the app's own version.
        buildConfigField("String", "SHELL_VERSION", quoted(""))
        buildConfigField("boolean", "GO", "false")
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
        // The release build under the debug key, so it installs on an emulator or a phone as it
        // is: the build to judge speed on (`scripts/run.sh --perf`). A debug build runs Compose
        // unoptimised and several times slower. Profileable: a system trace or a method trace
        // of it reads like the release's.
        create("perf") {
            initWith(getByName("release"))
            signingConfig = signingConfigs.getByName("debug")
            matchingFallbacks += "release"
            isProfileable = true
        }
    }

    // `perf` reaches a local server over plain HTTP as a debug build does (`run.sh --perf --demo`).
    sourceSets.getByName("perf").res.srcDir("src/debug/res")

    // Native code: the core is built for these three ABIs only (build-aar.sh), so MapLibre's x86
    // libraries are left out everywhere. `assemble…Release` writes one APK per ABI; the Play bundle
    // (`bundleRelease`, the build agent's `build` lane) is split by ABI on Play's side; debug builds
    // stay one universal APK, the file the dry-run lane, test.sh and Maestro install. AGP refuses
    // abiFilters and ABI splits together, hence one or the other.
    val abis = listOf("arm64-v8a", "armeabi-v7a", "x86_64")
    val splitApks = gradle.startParameter.taskNames.any { it.contains("assemble", ignoreCase = true) && it.contains("Release", ignoreCase = true) }
    if (splitApks) {
        splits {
            abi {
                isEnable = true
                reset()
                include(*abis.toTypedArray())
                isUniversalApk = false
            }
        }
    } else {
        defaultConfig.ndk.abiFilters += abis
    }

    packaging {
        // The libraries' own license files collide in one APK.
        resources.excludes += listOf("META-INF/{AL2.0,LGPL2.1}", "META-INF/LICENSE*", "META-INF/NOTICE*")
    }

    testOptions {
        unitTests {
            isIncludeAndroidResources = true
            // The core's bindings read Build.VERSION.SDK_INT to pick a cleaner; on the plain JVM
            // that reads as 0 instead of throwing.
            isReturnDefaultValues = true
            all {
                it.systemProperty("jna.library.path", hostCoreDir.path)
                it.systemProperty("odeon.bundleDir", bundleDir.path)
                it.systemProperty("robolectric.pixelCopyRenderMode", "hardware")
                // Robolectric downloads the Android it runs the tests on, once. From Google's
                // mirror of Maven Central: Central answers 429 to an address that asks too often,
                // which a shared runner's is.
                it.systemProperty(
                    "robolectric.dependency.repo.url",
                    "https://maven-central.storage-download.googleapis.com/maven2",
                )
                it.systemProperty("robolectric.dependency.repo.id", "maven-central-mirror")
                // Robolectric's android.system.SystemCleaner, which the core's bindings use on SDK 34.
                it.jvmArgs("--add-exports=java.base/jdk.internal.ref=ALL-UNNAMED")
                it.maxHeapSize = "2g"
            }
        }
    }
}

/** The bundled content as assets under `bundle/`, the layout ContentBundle reads. */
abstract class BundleAssetsTask : DefaultTask() {
    @get:InputDirectory @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val source: DirectoryProperty

    @get:OutputDirectory abstract val outputDir: DirectoryProperty

    @TaskAction
    fun copy() {
        val out = outputDir.get().asFile
        out.deleteRecursively()
        source.get().asFile.copyRecursively(out.resolve("bundle"))
    }
}

val bundleAssets = tasks.register<BundleAssetsTask>("bundleAssets") {
    source.set(bundleDir)
    outputDir.set(layout.buildDirectory.dir("generated/bundle/assets"))
}

/**
 * The map's sprite and glyphs (packages/map-style/assets) as assets under `map/`, which
 * an `app` style's `odeon://map/` becomes (`asset://map/`, see blocks/MapFiles). Copied at build
 * time, never committed twice.
 */
abstract class MapAssetsTask : DefaultTask() {
    @get:InputDirectory @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val source: DirectoryProperty

    @get:OutputDirectory abstract val outputDir: DirectoryProperty

    @TaskAction
    fun copy() {
        val out = outputDir.get().asFile
        out.deleteRecursively()
        for (dir in listOf("sprite", "glyphs")) source.get().asFile.resolve(dir).copyRecursively(out.resolve("map/$dir"))
    }
}

val mapAssets = tasks.register<MapAssetsTask>("mapAssets") {
    source.set(repoRoot.resolve("packages/map-style/assets"))
    outputDir.set(layout.buildDirectory.dir("generated/map/assets"))
}

/**
 * The families a theme can name (apps/fonts: a TTF and its licence each) as assets under `fonts/`,
 * which the theme reads (theme/ThemeEngine). Copied at build time, never committed twice.
 */
abstract class FontAssetsTask : DefaultTask() {
    @get:InputDirectory @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val source: DirectoryProperty

    @get:OutputDirectory abstract val outputDir: DirectoryProperty

    @TaskAction
    fun copy() {
        val out = outputDir.get().asFile
        out.deleteRecursively()
        source.get().asFile.copyRecursively(out.resolve("fonts"))
    }
}

val fontAssets = tasks.register<FontAssetsTask>("fontAssets") {
    source.set(repoRoot.resolve("apps/fonts"))
    outputDir.set(layout.buildDirectory.dir("generated/fonts/assets"))
}

// `openSourceLicenses`: what the app ships and under which licenses (licenses.gradle.kts).
apply(from = rootProject.file("licenses.gradle.kts"))

androidComponents {
    onVariants { variant ->
        // Kotlin sources under org/, Android resources under res/.
        variant.sources.kotlin?.addStaticSourceDirectory(generatedDir.path)
        coreBindings?.let { variant.sources.kotlin?.addStaticSourceDirectory(it.path) }
        variant.sources.res?.addStaticSourceDirectory(generatedDir.resolve("res").path)
        variant.sources.assets?.addGeneratedSourceDirectory(bundleAssets, BundleAssetsTask::outputDir)
        variant.sources.assets?.addGeneratedSourceDirectory(mapAssets, MapAssetsTask::outputDir)
        variant.sources.assets?.addGeneratedSourceDirectory(fontAssets, FontAssetsTask::outputDir)
    }
}

roborazzi {
    // Committed references: `./gradlew recordRoborazziDebug` rewrites them, `verifyRoborazziDebug` compares.
    outputDir.set(file("src/test/snapshots"))
}

if (coreBindings == null && !coreAar.exists()) {
    logger.warn("OpenodeonCore.aar is missing: run scripts/test.sh or crates/bindings-uniffi/scripts/build-aar.sh")
}

dependencies {
    if (coreBindings == null) implementation(files(coreAar))
    // The core's bindings call it through JNA; the AAR carries the Android native libraries.
    implementation(libs.jna) { artifact { type = "aar" } }

    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.material3)
    implementation(libs.compose.material.icons.extended)
    implementation(libs.compose.ui.tooling.preview)
    debugImplementation(libs.compose.ui.tooling)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.process)
    implementation(libs.androidx.browser)
    implementation(libs.androidx.core)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.okhttp)
    implementation(libs.coil.compose)
    implementation(libs.coil.network.okhttp)
    implementation(libs.media3.exoplayer)
    implementation(libs.maplibre)
    implementation(libs.zxing.core)
    // FCM only for a tenant with google-services.json (settings.gradle.kts includes the module then).
    findProject(":push-fcm")?.let { implementation(it) }

    // JNA's jar carries the host's native dispatch library, for the core on the JVM.
    testImplementation(libs.jna)
    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.ext.junit)
    testImplementation(platform(libs.compose.bom))
    testImplementation(libs.compose.ui.test.junit4)
    testImplementation(libs.roborazzi)
    testImplementation(libs.roborazzi.compose)
    testImplementation(libs.roborazzi.junit.rule)
    debugImplementation(libs.compose.ui.test.manifest)
}

// openodeon Go: -Pgo builds the draft app instead of an event's. Before the tenant seam,
// which it refuses to be combined with.
apply(from = "go.gradle")
// The tenant seam: -Ptenant=<dir> builds the app of that tenant. Last, so it can
// override defaultConfig. Keep this line when rewriting this file.
apply(from = "tenant.gradle")
