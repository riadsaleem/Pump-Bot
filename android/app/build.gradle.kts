plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.riyad.pumpbot"
    compileSdk = 36

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        applicationId = "com.riyad.pumpbot"
        minSdk = 24
        targetSdk = 36
        versionCode = 37
        versionName = "1.0.36"
    }

    signingConfigs {
        create("release") {
            storeFile = file("pumpbot.keystore")
            storePassword = "pumpbot2026key"
            keyAlias = "pumpbot"
            keyPassword = "pumpbot2026key"
        }
    }

    buildTypes {
        release {
            signingConfig = signingConfigs.getByName("release")
            isMinifyEnabled = false
            isShrinkResources = false
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}
