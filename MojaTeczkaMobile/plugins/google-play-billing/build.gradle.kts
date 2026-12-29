plugins {
  id("com.android.library")
  kotlin("android")
}

android {
  namespace = "com.eteczka.googleplaybilling"
  compileSdk = 34

  defaultConfig {
    minSdk = 24
    targetSdk = 34
    version = "1.0.0"
  }

  compileOptions {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
  }

  kotlinOptions {
    jvmTarget = "17"
  }

  buildFeatures {
    buildConfig = true
  }
}

dependencies {
  implementation("androidx.appcompat:appcompat:1.6.1")
  implementation("com.google.android.play:core:1.10.3")
  implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.7.3")
  implementation("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.7.3")

  testImplementation("junit:junit:4.13.2")
  testImplementation("org.mockito:mockito-core:5.5.1")
  testImplementation("org.mockito.kotlin:mockito-kotlin:5.1.0")
}
