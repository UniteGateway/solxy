# SolXY app-specific ProGuard / R8 rules.
#
# Capacitor's own `capacitor-android` and `capacitor-cordova-android-plugins`
# libraries ship `consumer-rules.pro` files that cover their internals — the
# rules below are defensive keeps for the reflection-based bridge surface
# in case aggressive R8 in the app module strips classes that are only
# reached from page JS.

# ─── WebView JavaScript interfaces ──────────────────────────────────────
# Methods annotated with @JavascriptInterface are called from page JS via
# reflection; R8 has no way of seeing those call sites and would otherwise
# strip them.
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# ─── Capacitor plugins ──────────────────────────────────────────────────
# Plugin classes and their @PluginMethod-annotated methods are resolved by
# name from the bridge — keep both.
-keep public class * extends com.getcapacitor.Plugin
-keepclassmembers class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.PluginMethod *;
}

# ─── Cordova plugin compatibility shim ──────────────────────────────────
# capacitor-cordova-android-plugins resolves CordovaPlugin subclasses by
# class name from `config.xml`.
-keep class org.apache.cordova.** { *; }
-keep public class * implements org.apache.cordova.CordovaPlugin

# ─── Crash-report friendliness ─────────────────────────────────────────
# Preserves line numbers so Play Console crash traces can be deobfuscated
# back to source lines. Adds a few tens of KB to the bundle.
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile
