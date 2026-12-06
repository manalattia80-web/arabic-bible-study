package com.arabicbible.study

import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine

class MainActivity: FlutterActivity() {
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        ApkUpdateBridge(this, flutterEngine.dartExecutor.binaryMessenger).register()
    }
}
