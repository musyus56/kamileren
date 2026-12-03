# Kamil Eren Academy: site, yönetim paneli ve kort sistemi (Firebase)

## Klasör yapısı

| Dosya / klasör | Ne işe yarar |
|---|---|
| `index.html` | Herkese açık site. Sol üstteki **Üye girişi** düğmesi `uye/index.html` sayfasını açar. |
| `admin.html` | Site yönetimi: duyurular, kayar pano, programlar, galeri, SSS ve iletişim bilgileri |
| `uye/` | Kort sistemi: üye girişi, üye paneli, kort yönetimi |
| `uye/admin-giris.html` | Kort yönetimi girişi ve ilk kurulum |
| `firebase-config.js` | Firebase bağlantı ayarları. Bütün sayfalar bu dosyayı kullanır. |
| `firestore.rules` | Güvenlik kuralları. Bu dosya sunucuya yüklenmez, Firebase konsoluna yapıştırılır. |

Sunucuya bütün klasör olduğu gibi yüklenir (`firestore.rules` ve `KURULUM.md` hariç). `uye` klasörü ana dosyalarla aynı yerde kalmalıdır.

## Firebase konsolunda bir kez yapılacaklar

Proje: **kamileren-a48d5**

1. **E-posta ile girişi açın:** *Build → Authentication → Get started → Sign-in method → Email/Password* yolunu izleyin. İlk seçeneği açıp kaydedin.
2. **Firestore'u oluşturun:** *Build → Firestore Database → Create database* yolunu izleyin. *Production mode*'u seçin, konum olarak `eur3 (Europe)` seçin.
3. **Kuralları yükleyin:** *Firestore Database → Rules* sekmesini açın. Oradaki metnin tamamını silip `firestore.rules` dosyasının içeriğini yapıştırın ve **Publish**'e basın.
4. **Alan adını ekleyin:** Site internete çıktığında *Authentication → Settings → Authorized domains* bölümüne alan adını ekleyin (örneğin `kamileren.com`). `localhost` listede zaten var.
5. *(İsteğe bağlı)* Şifre sıfırlama e-postalarının Türkçe gitmesi için *Authentication → Templates* bölümünde dili **Türkçe** yapın.

## İlk kurulum

1. Klasörü bir web sunucusundan açın. Bilgisayarınızda deneyecekseniz VS Code **Live Server** eklentisini ya da `npx serve` komutunu kullanın. Dosyaya çift tıklayarak (`file://`) açınca Firebase girişi düzgün çalışmayabilir.
2. `uye/admin-giris.html` sayfasını açın. Sistemde hiç yönetici yoksa **İlk kurulum** formu gelir. Kulüp adını ve kendi yönetici hesabınızı (e-posta ve şifre) girin.
3. Bu hesap hem **kort yönetimine** hem **site yönetimine** (`admin.html`) girer.

## Kim nereye girebilir

- **Site (`index.html`):** Herkes görür. Sitede Firebase ile ilgili hiçbir yazı görünmez.
- **Site yönetimi (`admin.html`):** Kort sisteminde rolü **Admin** olan hesaplar girebilir. Üst barda "Firebase bağlı" göstergesi vardır.
- **Kort yönetimi (`uye/admin.html`):** Yine sadece Admin hesapları girebilir. Burada da "Firebase bağlı" göstergesi vardır.
- **Üye paneli (`uye/member.html`):** Rolü **Üye** olan hesaplar girer. Üyeler kortların müsaitliğini görür ve rezervasyon talebi gönderir. Başka üyelerin adlarını, telefonlarını ve notlarını göremezler.

Yeni bir yönetici ya da üye eklemek için kort yönetiminde **Üyeler → Yeni üye** ekranını kullanın ve rolü seçin. Birinin yetkisini kaldırmak için rolünü **Üye** yapın ya da hesabını **devre dışı** bırakın.

## Yerel sürümden farklar

- **Şifre unutma:** Yönetici artık başkasının şifresini kendisi belirleyemez. Üyeler ekranındaki anahtar simgesi kullanıcıya bir **şifre sıfırlama e-postası** gönderir. Kullanıcılar kendi şifrelerini panelden değiştirmeye devam edebilir.
- **Hesap silme:** Silinen kullanıcı sisteme bir daha giremez. Aynı e-postayla yeniden hesap açmak isterseniz kişiyi Firebase konsolundaki *Authentication → Users* listesinden de silin.
- **Haftalık sıfırlama:** Takvim pazar 23:59'da kendiliğinden yeni haftaya geçer. Biten haftanın arşivlenmesi, bir yönetici kort yönetimini açtığında yapılır.
- **Eski yerel veriler:** Yerel sürümde *Ayarlar → Yedeği İndir* ile aldığınız yedeği, Firebase sürümünde *Ayarlar → Yedeği Yükle* ile yükleyebilirsiniz. Ayarlar, ders programı ve takvim aktarılır. Üye hesapları güvenlik nedeniyle aktarılamaz, onları yeniden oluşturmanız gerekir.

## Ücretsiz plan limitleri

Spark (ücretsiz) planda her gün 50.000 okuma ve 20.000 yazma hakkı var. Bir akademi için bu fazlasıyla yeterli. Site fotoğrafları küçültülüp Firestore'a kaydedildiği için ücretli Storage hizmeti gerekmez.
