# ÖdeBil Mobil (Android)

Web uygulamasının aynı kodunu telefona kurulan bir APK'ya dönüştürür. Dosyalar uygulamanın içindedir; web sitesine bağlı değildir. Paket kimliği `io.github.kamuzalabs.odebil.app`, Play'deki sürümün (`io.github.kamuzalabs.odebil`) yanına kurulur.

Web sürümünden farkları:

- **Hatırlatma:** telefonun alarmıyla her gün seçilen saatte gelir; uygulama kapalıyken, internetsizken ve telefon yeniden başladıktan sonra da çalışır. Bildirimde **Ödedim** düğmesi vardır.
- **Google girişi:** telefondaki Google hesabı seçilir. Senkron aynı Firebase projesini kullanır.
- **Yedekler:** kaydedilecek yer sorulur.

| Dosya | Görevi |
|---|---|
| `build-www.mjs` | Kökteki web dosyalarını ve Firebase'i `www/` içine toplar |
| `src/native.js` | Web arayüzü ile telefon arasındaki köprü (`window.OdebilNative`) |
| `android/.../OdebilPlugin.java` | Bildirim izni, dosya kaydetme, paylaşım, Google girişi |
| `android/.../Reminders.java` | Günlük hatırlatma |

## Derleme

Gerekenler: Node 24, JDK 21, Android SDK (`ANDROID_HOME`).

```sh
cd mobile
npm ci
npm run apk
```

APK `android/app/build/outputs/apk/release/app-release.apk` olarak çıkar. Her yeni sürümde `android/app/build.gradle` içindeki `versionCode` artırılır; `versionName` ile `package.json` sürümü aynı tutulur.

**İmza:** anahtar depoda tutulmaz. `android/keystore.properties` dosyasına `storeFile`, `storePassword`, `keyAlias` ve `keyPassword` yazılır. Başka anahtarla imzalanan APK, telefondakinin üzerine kurulamaz ve Google girişi çalışmaz.

## Google girişi için bir kerelik ayar

Firebase konsolu → **Proje ayarları → Genel → Uygulama ekle → Android**:

- Paket adı: `io.github.kamuzalabs.odebil.app`
- SHA-1: `EB:9F:95:C2:C8:EA:83:41:D1:40:DD:6E:FB:63:62:48:82:EB:24:5C`

`google-services.json` dosyasını indirmek gerekmez.
