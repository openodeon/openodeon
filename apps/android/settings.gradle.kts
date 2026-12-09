pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "openodeon"

include(":app")
// openodeon Scan, the check-in app: its own application (com.openodeon.scan), no event content.
include(":scan")

// FCM lives in its own module so a build without Firebase has none of its code: no
// firebase-messaging or Play services on the classpath, no messaging service in the manifest. It is
// included only for a tenant (-Ptenant=<dir>, resolved as app/tenant.gradle resolves it) whose
// directory holds google-services.json.
val tenantDir = providers.gradleProperty("tenant").orNull?.takeIf { it.isNotEmpty() }
    ?.let { File(it).takeIf(File::isAbsolute) ?: settingsDir.resolve("app").resolve(it) }
if (tenantDir?.resolve("google-services.json")?.isFile == true) {
    include(":push-fcm")
}
