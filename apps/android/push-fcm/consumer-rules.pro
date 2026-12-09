# The app reaches the bridge by reflection (com.openodeon.app.push.FcmTransport).
-keep class com.openodeon.push.fcm.FcmBridge {
    public static final com.openodeon.push.fcm.FcmBridge INSTANCE;
    public *;
}
