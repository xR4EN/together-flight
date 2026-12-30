# 一起飞行 Android wrapper

This project packages the locally hosted game files in `app/src/main/assets/www/` into an offline Android app. The page is served from `https://appassets.androidplatform.net/assets/www/index.html` through AndroidX `WebViewAssetLoader`; the manifest intentionally does not request `INTERNET` or broad storage access.

## Build a local debug APK

The project uses Android Gradle Plugin 8.5.2, Gradle 8.7, JDK 17, and Android SDK platform 35. Set the SDK location in an ignored `local.properties` file if Gradle does not find it automatically:

```properties
sdk.dir=/absolute/path/to/android/sdk
```

First prepare the game assets from the repository root. Pass the exported JSON explicitly to embed the current boards and progress:

```sh
node scripts/prepare-android.cjs --seed '/absolute/path/to/exported-backup.json'
```

Without `--seed`, the package starts with blank boards. The generated assets are ignored by Git. A seeded first launch writes the document to local storage; subsequent starts prefer the existing local state.

Then from this Android directory, run:

```sh
./gradlew assembleDebug
```

The debug APK is written to `app/build/outputs/apk/debug/app-debug.apk` and is signed with the local debug key. This is for local installation and testing, not store distribution.

## App behavior

- JavaScript and DOM storage are enabled so the game can retain its local state across restarts.
- Web content loads only from the app-controlled asset origin. File URL access is disabled, and external navigation and network subresources are blocked.
- Image and JSON imports use Android's document picker. Export opens Android's create-document picker and writes a JSON file up to 512 KiB.
- The export bridge dispatches `flight-backup-result` with `detail.ok`, `detail.cancelled`, or `detail.error` after the picker completes.
- System bars, display cutouts, and keyboard resizing are handled by the Activity. The Activity follows device rotation.
