# kotlinx.serialization: keep the generated serializers of the wire types.
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.**
-keepclassmembers class com.openodeon.** {
    *** Companion;
}
-keepclasseswithmembers class com.openodeon.** {
    kotlinx.serialization.KSerializer serializer(...);
}
-keep class com.openodeon.generated.** { *; }

# The core's AAR brings its own rules for JNA and its bindings; JNA's desktop-only references:
-dontwarn java.awt.**

# openodeon Go (-Pgo): the scanner is found by name (go/CodeScanner.kt); no class of the event's app.
-keep class com.openodeon.app.go.PlayCodeScanner { <init>(); }
# Google's scanner starts through ML Kit's registrars, which ML Kit makes by name from the manifest.
-keep class * implements com.google.firebase.components.ComponentRegistrar { <init>(); }

# A tenant build with link hosts: the install referrer source is found by name (navigation/InstallLink.kt).
-keep class com.openodeon.app.navigation.PlayInstallReferrer { <init>(android.content.Context); }
