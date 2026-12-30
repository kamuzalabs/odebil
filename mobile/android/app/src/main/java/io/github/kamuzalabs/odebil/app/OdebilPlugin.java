package io.github.kamuzalabs.odebil.app;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.CancellationSignal;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/** Web arayüzünün kullandığı telefon özellikleri (JS tarafı: mobile/src/native.js). */
@CapacitorPlugin(
    name = "Odebil",
    permissions = @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = OdebilPlugin.NOTIF)
)
public class OdebilPlugin extends Plugin {

    static final String NOTIF = "notifications";
    static final String EXTRA_PAY_ID = "odebil.payId";

    @Override
    public void load() {
        // Ekran yeniden oluşturulduğunda aynı paylaşım ya da bildirim ikinci kez işlenmesin.
        handleIntent(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        handleIntent(intent);
    }

    private void handleIntent(Intent intent) {
        if (intent == null || (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        String payId = intent.getStringExtra(EXTRA_PAY_ID);
        if (payId != null) {
            intent.removeExtra(EXTRA_PAY_ID);
            notifyListeners("pay", new JSObject().put("id", payId), true);
        } else if (Intent.ACTION_SEND.equals(intent.getAction())) {
            CharSequence subject = intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT);
            CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
            intent.setAction(Intent.ACTION_MAIN);
            String all = ((subject == null ? "" : subject + "\n") + (text == null ? "" : text)).trim();
            if (!all.isEmpty()) notifyListeners("share", new JSObject().put("text", all), true);
        }
    }

    // ---------- Bildirimler ----------

    private void resolveNotifState(PluginCall call) {
        String state;
        if (NotificationManagerCompat.from(getContext()).areNotificationsEnabled()) {
            state = "granted";
        } else if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            state = "denied"; // eski sürümlerde sorulmaz, yalnızca ayarlardan açılır
        } else {
            PermissionState p = getPermissionState(NOTIF);
            state = p == PermissionState.DENIED || p == PermissionState.GRANTED ? "denied" : "default";
        }
        call.resolve(new JSObject().put("state", state));
    }

    @PluginMethod
    public void notifState(PluginCall call) {
        resolveNotifState(call);
    }

    @PluginMethod
    public void requestNotif(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && getPermissionState(NOTIF) != PermissionState.GRANTED) {
            requestPermissionForAlias(NOTIF, call, "notifPermissionResult");
        } else {
            resolveNotifState(call);
        }
    }

    @PermissionCallback
    private void notifPermissionResult(PluginCall call) {
        resolveNotifState(call);
    }

    @PluginMethod
    public void openNotifSettings(PluginCall call) {
        getActivity()
            .startActivity(
                new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName())
            );
        call.resolve();
    }

    @PluginMethod
    public void setReminders(PluginCall call) {
        Reminders.save(getContext(), call.getArray("items").toString(), call.getString("hour", "09:00"));
        Reminders.refresh(getContext());
        call.resolve();
    }

    @PluginMethod
    public void testNotif(PluginCall call) {
        Reminders.show(getContext(), "test", "ÖdeBil test bildirimi", "Bildirimler çalışıyor 🎉", null);
        call.resolve();
    }

    // ---------- Dosyaya kaydetme ----------

    @PluginMethod
    public void saveFile(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(call.getString("type", "application/octet-stream"))
            .putExtra(Intent.EXTRA_TITLE, call.getString("name"));
        startActivityForResult(call, intent, "saveFileResult");
    }

    @ActivityCallback
    private void saveFileResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri uri = result.getData() == null ? null : result.getData().getData();
        if (result.getResultCode() != Activity.RESULT_OK || uri == null) {
            call.resolve(new JSObject().put("saved", false));
            return;
        }
        try (OutputStream out = getContext().getContentResolver().openOutputStream(uri, "wt")) {
            out.write(call.getString("text", "").getBytes(StandardCharsets.UTF_8));
        } catch (Exception e) {
            call.reject("Dosya yazılamadı: " + e.getMessage());
            return;
        }
        call.resolve(new JSObject().put("saved", true));
    }

    // ---------- Google girişi ----------

    @PluginMethod
    public void googleSignIn(PluginCall call) {
        GetCredentialRequest request = new GetCredentialRequest.Builder()
            .addCredentialOption(new GetSignInWithGoogleOption.Builder(call.getString("clientId")).build())
            .build();
        CredentialManager.create(getContext()).getCredentialAsync(
            getActivity(),
            request,
            new CancellationSignal(),
            ContextCompat.getMainExecutor(getContext()),
            new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                @Override
                public void onResult(GetCredentialResponse response) {
                    Credential c = response.getCredential();
                    if (!GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(c.getType())) {
                        call.reject("Beklenmeyen giriş yanıtı");
                        return;
                    }
                    call.resolve(new JSObject().put("idToken", GoogleIdTokenCredential.createFrom(c.getData()).getIdToken()));
                }

                @Override
                public void onError(@NonNull GetCredentialException e) {
                    boolean cancelled = e instanceof GetCredentialCancellationException;
                    call.reject(e.getMessage() == null ? e.getType() : e.getMessage(), cancelled ? "cancelled" : "sign-in-failed");
                }
            }
        );
    }
}
