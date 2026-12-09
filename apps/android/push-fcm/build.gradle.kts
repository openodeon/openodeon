// FCM for a tenant with google-services.json (settings.gradle.kts includes this module only then,
// and app/build.gradle.kts depends on it only then). firebase-messaging alone: analytics and data
// collection stay off (src/main/AndroidManifest.xml). The Firebase project is the customer's own;
// app/tenant.gradle writes its values from google-services.json into resources, so no
// google-services Gradle plugin is involved.
plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.detekt)
}

android {
    namespace = "com.openodeon.push.fcm"
    compileSdk = 37
    defaultConfig {
        minSdk = 26
        consumerProguardFiles("consumer-rules.pro")
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.messaging)
}
