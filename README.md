# ÖdeBil

Kişisel ödemelerini takip eden, son günden önce hatırlatan, kayıtlarını hem cihazda hem bulutta tutan web uygulaması. Android'de ana ekrana eklenip uygulama gibi kullanılır, internetsiz de çalışır.

## Özellikler

- Ödeme ekleme ve düzenleme: ad, tutar, para birimi, kategori, son gün, not
- Tekrar: tek seferlik, haftalık, aylık, 3 ayda bir, yıllık. "Ödedim" deyince sonraki döneme geçer (ayın 31'i gibi günler korunur)
- Taksit takibi: toplam taksit girilirse son taksitte ödeme kendiliğinden tamamlanır
- Tahmini tutar: faturalar gibi değişen tutarlar için; öderken gerçek tutar yazılır
- Hatırlatma bildirimi: her ödeme için kaç gün önce uyarılacağı, günlük bildirim saati
- Özet ekranı: sıradaki ödeme takvim yaprağı olarak, gecikenler, 7 gün içindekiler, ay toplamları, kategori dağılımı
- Gelecek aylar: önümüzdeki 3 (istenirse 12) ayın toplam ödemesi; aya dokununca ödemeler tek tek görünür. Tutarı henüz belli olmayanlar toplama katılmaz, ayrıca belirtilir
- Geçmiş: aylara göre ödeme kayıtları, yanlış işaretlemeyi geri alma
- Projeler (Ödemeler sekmesinde): inşaat, tadilat gibi tek seferlik işlerin giderleri; her gider kalem, tutar, tarih ve açıklamayla eklenir, kalem bazında ve genel toplam görülür. Aylık ödeme toplamlarına karışmaz
- Varlıklar (Ödemeler sekmesinde): altın, döviz gibi birikimler; türleri, birimlerini ve kurlarını sen tanımlarsın, değerler ve toplam TL olarak bu kurlarla hesaplanır. Kurlar otomatik çekilmez, **Kurları güncelle** ile topluca girilir
- Kısmi / asgari ödeme: kalan tutar faiziyle sonraki döneme devredebilir
- Ekstreden güncelle: banka ekstre SMS'i ya da e-postası Android'de **Paylaş → ÖdeBil** ile gönderilir (veya yapıştırılır); dönem borcu, asgari tutar ve son ödeme günü bulunup ilgili kart ödemesine işlenir
- Ödeme simgeleri
- Bulut senkronu (Firebase, Google girişi), cihazlar arası
- JSON yedek alma/geri yükleme, CSV dışa aktarma
- Açık/koyu tema, varsayılan para birimi, kategori listesi

## Dosyalar

| Dosya | Görevi |
|---|---|
| `index.html`, `styles.css` | Arayüz |
| `js/app.js` | Uygulama mantığı ve ekranlar |
| `js/projects.js` | Projeler ve gider kalemleri |
| `js/assets.js` | Varlıklar, türleri ve kurları |
| `js/db.js` | Cihazda kayıt (IndexedDB) |
| `js/sync.js` | Firebase senkronu |
| `js/reminders-core.js` | Hatırlatma hesaplama (sayfa ve service worker ortak) |
| `mobile/` | Android uygulaması (APK) |
| `sw.js` | Çevrimdışı çalışma ve arka plan bildirimleri |
| `firebase-config.js` | Firebase yapılandırman |
| `firestore.rules` | Firestore güvenlik kuralları |

Web sürümünün derleme adımı yoktur, dosyalar olduğu gibi yayınlanır.

## 1. GitHub Pages'te yayınlama

1. GitHub'da yeni bir depo aç (ör. `odebil`) ve bu klasördeki her şeyi kök dizine yükle.
2. Depoda **Settings → Pages** bölümüne gir. *Source* olarak **Deploy from a branch**, dal olarak `main` ve klasör olarak `/ (root)` seç.
3. Birkaç dakika sonra uygulama `https://KULLANICI_ADIN.github.io/odebil/` adresinde açılır.

Yerelde denemek için: `python3 -m http.server 8000` ve tarayıcıda `http://localhost:8000`.

## 2. Firebase bulut senkronu

1. <https://console.firebase.google.com> adresinde **Proje ekle** ile yeni proje oluştur (Analytics gerekmez).
2. **Build → Authentication → Get started → Sign-in method** altında **Google**'ı etkinleştir.
3. **Authentication → Settings → Authorized domains** listesine `KULLANICI_ADIN.github.io` ekle.
4. **Build → Firestore Database → Create database**. Konum olarak `eur3` (Avrupa) uygun, *production mode* ile başlat.
5. Firestore'da **Rules** sekmesine `firestore.rules` dosyasının içeriğini yapıştır ve **Publish** de.
6. **Proje ayarları (dişli) → Genel → Uygulamalarınız → Web (</>)** ile bir web uygulaması ekle. Gösterilen `firebaseConfig` nesnesini kopyala.
7. Bunu iki yoldan biriyle uygulamaya ver:
   - `firebase-config.js` dosyasındaki `window.FIREBASE_CONFIG = null;` satırını yapılandırmanla değiştir (tüm cihazlarda hazır gelir), ya da
   - Uygulamada **Ayarlar → Firebase ayarları** kutusuna yapıştırıp **Kaydet** de (yalnızca o cihazda).
8. **Ayarlar → Google ile giriş yap**. Kayıtların buluta gider, diğer cihazda aynı hesapla girince gelir.

**1.8.0 veya 1.9.0'a güncelleyenler:** projelerin ve varlıkların da senkronlanması için 5. adımı yeni `firestore.rules` içeriğiyle bir kez tekrarla.

Firebase web yapılandırması gizli bilgi değildir; verini koruyan şey 5. adımdaki kurallardır. Ücretsiz Spark planı kişisel kullanım için fazlasıyla yeterlidir.

## 3. Android'de kullanma

1. Telefonda Chrome ile uygulama adresini aç.
2. Menü (⋮) → **Ana ekrana ekle** / **Uygulamayı yükle**.
3. Uygulamayı aç, **Ayarlar → Bildirimlere izin ver**.

### Bildirimler hakkında bilmen gerekenler

- Uygulama açıldığında ve açıkken her 30 dakikada bir, bildirim saatinden sonra yaklaşan ve geciken ödemeler için bildirim gelir (her ödeme için günde bir kez).
- Ana ekrana eklenmiş PWA'larda Chrome, *periodic background sync* ile uygulama kapalıyken de yaklaşık günde bir kez kontrol yapabilir. Ne zaman çalışacağına tarayıcı karar verir; garantili değildir.
- Kapalıyken **kesin** hatırlatma istersen sonraki adım seçenekleri:
  - **ÖdeBil Mobil (APK):** Aynı kod yerel uygulama olarak derlenir, bildirimler telefonda saatinde zamanlanır, internet gerekmez. En güvenilir yol. Ayrıntılar: [`mobile/`](mobile/README.md).
  - **GitHub Actions + Web Push:** Her sabah çalışan ücretsiz bir GitHub görevi Firestore'u okuyup telefonuna bildirim gönderir.

## Lisanslar

Bricolage Grotesque yazı tipi SIL Open Font License 1.1 ile dağıtılır.
