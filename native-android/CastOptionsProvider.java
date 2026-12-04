package com.liquid.flacplayer;

import android.content.Context;
import com.google.android.gms.cast.CastMediaControlIntent;
import com.google.android.gms.cast.framework.CastOptions;
import com.google.android.gms.cast.framework.OptionsProvider;
import com.google.android.gms.cast.framework.SessionProvider;
import java.util.List;

/** v324 (owner: casting): Google's Cast library asks this class which receiver app to use: the standard Default Media Receiver (no own receiver app needed). */
public class CastOptionsProvider implements OptionsProvider {
  @Override public CastOptions getCastOptions(Context context) {
    return new CastOptions.Builder().setReceiverApplicationId(CastMediaControlIntent.DEFAULT_MEDIA_RECEIVER_APPLICATION_ID).build();
  }
  @Override public List<SessionProvider> getAdditionalSessionProviders(Context context) { return null; }
}
