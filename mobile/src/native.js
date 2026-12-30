// Android uygulamasının köprüsü. Yalnızca APK'da yüklenir (build-www.mjs index.html'e ekler);
// web sürümünde window.OdebilNative tanımsız kalır ve app.js tarayıcı yollarını kullanır.
import { registerPlugin, SystemBars } from '@capacitor/core';
import { App } from '@capacitor/app';

const Odebil = registerPlugin('Odebil'); // android/.../OdebilPlugin.java

// Firebase projesinin web istemci kimliği (gizli değildir): Google girişinin Firebase'de geçerli olması için gerekir.
const WEB_CLIENT_ID = '257443563426-c8600mnkrv6f2bgjbom4qclsb8bbb5ul.apps.googleusercontent.com';

const native = {
  notifState: 'default', // granted | denied | default (tarayıcıdaki adlarla aynı)

  async refreshNotifState() { return (native.notifState = (await Odebil.notifState()).state); },
  async requestNotif() { return (native.notifState = (await Odebil.requestNotif()).state); },
  openNotifSettings: () => Odebil.openNotifSettings(),
  testNotif: () => Odebil.testNotif(),

  /** Ödemeleri telefona bildirir; hangi gün neyin hatırlatılacağını alarm çalınca yerel kod hesaplar. */
  setReminders(payments, hour) {
    const items = payments
      .filter(p => !p.deleted && p.active !== false && p.dueDate)
      .map(p => ({
        id: p.id, name: p.name, dueDate: p.dueDate,
        remindDays: Number.isFinite(+p.remindDays) ? +p.remindDays : 3,
        body: window.ReminderCore.text({ p, days: 0 }).body,
      }));
    return Odebil.setReminders({ items, hour: hour || '09:00' });
  },

  /** Konum seçtirip dosyayı yazar. Vazgeçilirse false döner. */
  saveFile: async (name, text, type) => (await Odebil.saveFile({ name, text, type })).saved,

  googleIdToken: async () => (await Odebil.googleSignIn({ clientId: WEB_CLIENT_ID })).idToken,

  onShare: cb => Odebil.addListener('share', e => cb(e.text)),
  onPay: cb => Odebil.addListener('pay', e => cb(e.id)),
  /** cb true dönerse geri tuşu uygulama içinde kullanılmıştır; yoksa uygulama arka plana iner. */
  onBack: cb => App.addListener('backButton', () => { if (!cb()) App.minimizeApp(); }),

  setTheme(theme) { // auto | light | dark
    SystemBars.setStyle({ style: { light: 'LIGHT', dark: 'DARK' }[theme] || 'DEFAULT' }).catch(() => {});
  },
};
window.OdebilNative = native;
