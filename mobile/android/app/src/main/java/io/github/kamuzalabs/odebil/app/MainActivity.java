package io.github.kamuzalabs.odebil.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(OdebilPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
