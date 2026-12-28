package in.wellwithkarnataka.printer;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Experimental local printer companion. No network, disk, sale creation or customer-data logging. */
public final class MainActivity extends Activity {
    private static final int BLUETOOTH_PERMISSION=41;
    private final ExecutorService worker=Executors.newSingleThreadExecutor();
    private BluetoothAdapter adapter;
    private BluetoothDevice selected;
    private boolean physicallyVerified, awaitingTestConfirmation, busy, loading, foreground;
    private int receiptEpoch;
    private Bitmap receipt;
    private SppPrinter active;
    private TextView status, printer;
    private Button select, test, verify, print, clear, pair;
    private ImageView preview;
    private String selectedLabel="";

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE); // no screenshots/recents receipt preview
        BluetoothManager manager=getSystemService(BluetoothManager.class);
        adapter=manager==null?null:manager.getAdapter();
        ScrollView scroll=new ScrollView(this);
        LinearLayout content=new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(dp(18),dp(16),dp(18),dp(16));
        scroll.setOnApplyWindowInsetsListener((v,insets)->{
            scroll.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),
                insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());
            return insets;
        });
        scroll.addView(content);
        TextView title=new TextView(this);title.setText("WELLWITH Printer");title.setTextSize(26);
        content.addView(title);
        TextView hint=new TextView(this);
        hint.setText("EC58B · Experimental 58 mm Bluetooth printer\nPair in Android Settings, choose the printer, and verify a non-customer test receipt first. This is not a one-click browser printer.");
        content.addView(hint);
        printer=new TextView(this);content.addView(printer);
        pair=addButton(content,"1. Open Android Bluetooth settings",()->startActivity(new Intent(Settings.ACTION_BLUETOOTH_SETTINGS)));
        select=addButton(content,"2. Choose paired printer",this::choosePrinter);
        test=addButton(content,"3. Print TEST receipt",this::testReceipt);
        verify=addButton(content,"Test physically printed correctly",()->{
            if(selected==null||!awaitingTestConfirmation||busy)return;
            physicallyVerified=true;awaitingTestConfirmation=false;
            show("Printer verified for this session. Share a 58 mm receipt image from WELLWITH OS.");
        });
        print=addButton(content,"Print shared receipt",this::confirmPrint);
        clear=addButton(content,"Discard shared receipt",()->{discard();show("Receipt discarded.");});
        status=new TextView(this);
        status.setTextIsSelectable(false);
        if(Build.VERSION.SDK_INT>=19)status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        content.addView(status);
        preview=new ImageView(this);preview.setAdjustViewBounds(true);
        preview.setContentDescription("Shared 58 mm receipt image to review");
        preview.setScaleType(ImageView.ScaleType.FIT_CENTER);
        content.addView(preview,new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,LinearLayout.LayoutParams.WRAP_CONTENT));
        setContentView(scroll);
        show("Choose and test the printer, or share a WELLWITH 58 mm PNG.");
        acceptShare(getIntent());
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if(busy){show("Printer action in progress. Share the next receipt after it finishes.");return;}
        acceptShare(intent);
    }

    private int dp(int n){return (int)(n*getResources().getDisplayMetrics().density+0.5f);}
    private Button addButton(LinearLayout box,String label,Runnable handler){
        Button b=new Button(this);b.setText(label);b.setAllCaps(false);b.setOnClickListener(v->handler.run());
        box.addView(b,new LinearLayout.LayoutParams(-1,-2));return b;
    }

    private boolean hasBluetoothPermission(){
        return Build.VERSION.SDK_INT<31 || checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT)==PackageManager.PERMISSION_GRANTED;
    }
    private void refresh(){
        boolean available=!busy&&!loading;
        printer.setText(selected==null?"No printer selected":"Selected: "+selectedLabel+(physicallyVerified?" · Test confirmed":" · Test not yet confirmed"));
        pair.setEnabled(!busy);
        select.setEnabled(available&&adapter!=null);
        test.setEnabled(available&&selected!=null);
        verify.setVisibility(awaitingTestConfirmation?View.VISIBLE:View.GONE);
        verify.setEnabled(available&&awaitingTestConfirmation);
        print.setEnabled(available&&selected!=null&&physicallyVerified&&receipt!=null);
        clear.setEnabled(!busy&&receipt!=null);
        preview.setVisibility(receipt==null?View.GONE:View.VISIBLE);
    }
    private void show(String text){ status.setText(text);refresh(); }

    @android.annotation.SuppressLint("MissingPermission")
    private void choosePrinter(){
        if(busy||loading||adapter==null)return;
        if(!hasBluetoothPermission()){
            requestPermissions(new String[]{Manifest.permission.BLUETOOTH_CONNECT},BLUETOOTH_PERMISSION);
            return; // no connection/print triggered by granting permission
        }
        try {
            if(!adapter.isEnabled()){show("Turn on Bluetooth in Android Settings.");return;}
            List<BluetoothDevice> devices=new ArrayList<>(adapter.getBondedDevices());
            if(devices.isEmpty()){show("No paired devices. Pair the EC58B in Android Bluetooth settings first.");return;}
            String[] options=new String[devices.size()];
            for(int i=0;i<devices.size();i++){
                BluetoothDevice d=devices.get(i);String name=d.getName();
                String address=d.getAddress();
                options[i]=(name==null?"Unnamed paired device":name)+(address==null?"":" · ending "+address.substring(Math.max(0,address.length()-5)));
            }
            new AlertDialog.Builder(this).setTitle("Choose your Everycom EC58B")
                .setItems(options,(dialog,which)->{
                    selected=devices.get(which);selectedLabel=options[which];
                    physicallyVerified=false;awaitingTestConfirmation=false;
                    show("Printer selected. Print a TEST receipt and confirm it before printing customer receipts.");
                }).setNegativeButton("Cancel",null).show();
        } catch(SecurityException e){show("Bluetooth permission unavailable. Grant Nearby Devices permission, then choose the printer.");}
    }

    @Override public void onRequestPermissionsResult(int request,String[] permissions,int[] results){
        super.onRequestPermissionsResult(request,permissions,results);
        if(request==BLUETOOTH_PERMISSION)
            show(hasBluetoothPermission()?"Nearby Devices allowed. Tap Choose paired printer.":"Permission denied. No printer will be contacted.");
    }

    /** The Android share target cannot authenticate the sender. Validate format/size and show a preview.
     * User must explicitly confirm the image before local printing. Do not trust a file name, URI authority or extras.
     */
    @SuppressWarnings("deprecation")
    private void acceptShare(Intent intent){
        if(intent==null||!Intent.ACTION_SEND.equals(intent.getAction()))return;
        setIntent(new Intent()); // do not retain the share URI in activity intent or saved state
        discard();
        if(!"image/png".equals(intent.getType())){show("Only a WELLWITH 58 mm PNG receipt can be shared.");return;}
        Uri uri;
        try{
            uri=Build.VERSION.SDK_INT>=33?intent.getParcelableExtra(Intent.EXTRA_STREAM,Uri.class):(Uri)intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if(uri==null&&intent.getClipData()!=null&&intent.getClipData().getItemCount()==1)
                uri=intent.getClipData().getItemAt(0).getUri();
            if(uri==null||!"content".equals(uri.getScheme())||intent.getClipData()!=null&&
                (intent.getClipData().getItemCount()!=1||!uri.equals(intent.getClipData().getItemAt(0).getUri()))){
                show("Share a single PNG from WELLWITH OS.");return;
            }
        }catch(RuntimeException e){show("Shared receipt is invalid.");return;}
        final Uri incoming=uri;
        final int epoch=++receiptEpoch;
        loading=true;show("Checking shared receipt…");
        worker.execute(()->{
            Bitmap decoded=null;
            try {
                // Read a bounded copy once; prevents changing the data between header validation and decoding.
                byte[] bytes;
                try(InputStream in=getContentResolver().openInputStream(incoming)){
                    if(in==null)throw new IOException("No image");
                    ByteArrayOutputStream buffer=new ByteArrayOutputStream();byte[] chunk=new byte[8192];int n;
                    while((n=in.read(chunk))!=-1){
                        if(n==0)throw new IOException("Image stream stalled");
                        if(buffer.size()+n>ReceiptRaster.MAX_PNG_BYTES)throw new IOException("Image too large");
                        buffer.write(chunk,0,n);
                    }
                    bytes=buffer.toByteArray();
                }
                int h=ReceiptRaster.validatePngHeader(bytes);
                BitmapFactory.Options options=new BitmapFactory.Options();options.inJustDecodeBounds=true;
                BitmapFactory.decodeByteArray(bytes,0,bytes.length,options);
                if(options.outWidth!=ReceiptRaster.WIDTH||options.outHeight!=h||!"image/png".equals(options.outMimeType))
                    throw new IOException("PNG bounds mismatch");
                BitmapFactory.Options full=new BitmapFactory.Options();full.inPreferredConfig=Bitmap.Config.ARGB_8888;full.inScaled=false;
                decoded=BitmapFactory.decodeByteArray(bytes,0,bytes.length,full);
                if(decoded==null||decoded.getWidth()!=ReceiptRaster.WIDTH||decoded.getHeight()!=h)
                    throw new IOException("Unable to decode receipt");
                Bitmap ready=decoded;decoded=null;
                runOnUiThread(()->{
                    if(isDestroyed()||epoch!=receiptEpoch){ready.recycle();return;}
                    loading=false;receipt=ready;preview.setImageBitmap(receipt);
                    show("Review the complete image. It will be printed only when you confirm Print shared receipt.");
                });
            }catch(IOException|RuntimeException e){
                runOnUiThread(()->{if(!isDestroyed()&&epoch==receiptEpoch){loading=false;show("Invalid, oversized or unavailable PNG. Share a 384-pixel-wide WELLWITH receipt again.");}});
            }finally{if(decoded!=null)decoded.recycle();}
        });
    }

    private void discard(){
        receiptEpoch++;loading=false;
        if(preview!=null)preview.setImageDrawable(null);
        if(receipt!=null){receipt.recycle();receipt=null;}
    }

    private void testReceipt(){
        if(selected==null||busy||loading)return;
        if(!hasBluetoothPermission()){show("Bluetooth permission needed. Choose paired printer again.");return;}
        new AlertDialog.Builder(this).setTitle("Print synthetic test?")
            .setMessage("Printer: "+selectedLabel+"\n\nNo invoice, customer or payment data will be sent. Confirm the output before using this printer.")
            .setPositiveButton("Print TEST",(d,w)->{
                physicallyVerified=false;awaitingTestConfirmation=false;
                Bitmap sample=Bitmap.createBitmap(384,144,Bitmap.Config.ARGB_8888);
                Canvas c=new Canvas(sample);c.drawColor(Color.WHITE);
                Paint p=new Paint(Paint.ANTI_ALIAS_FLAG);p.setColor(Color.BLACK);p.setTextSize(24);p.setFakeBoldText(true);
                c.drawText("WELLWITH PRINT TEST",16,32,p);p.setFakeBoldText(false);p.setTextSize(18);
                c.drawText("NOT AN INVOICE",16,62,p);
                c.drawRect(12,82,372,85,p);c.drawRect(12,100,24,124,p);c.drawRect(360,100,372,124,p);
                int[] pixels=new int[384*144];sample.getPixels(pixels,0,384,0,0,384,144);sample.recycle();
                send(true,144,pixels);
            }).setNegativeButton("Cancel",null).show();
    }

    private void confirmPrint(){
        if(receipt==null||selected==null||!physicallyVerified||busy||loading)return;
        if(!hasBluetoothPermission()){show("Bluetooth permission needed. Choose paired printer again.");return;}
        final Bitmap reviewed=receipt;final BluetoothDevice reviewedPrinter=selected;
        new AlertDialog.Builder(this).setTitle("Print one receipt?")
            .setMessage("Print the image shown on screen to "+selectedLabel+"? This will not create or change a sale.")
            .setPositiveButton("Print one copy",(d,w)->{
                if(busy||loading||receipt!=reviewed||selected!=reviewedPrinter||!physicallyVerified)return;
                int h=receipt.getHeight();int[] pixels=new int[ReceiptRaster.WIDTH*h];
                receipt.getPixels(pixels,0,ReceiptRaster.WIDTH,0,0,ReceiptRaster.WIDTH,h);
                // Remove the queued image before transmission: no automatic replay or duplicate after uncertain failure.
                discard();send(false,h,pixels);
            }).setNegativeButton("Cancel",null).show();
    }

    private void send(boolean sample,int height,int[] pixels){
        if(busy||selected==null||!foreground)return;
        final BluetoothDevice device=selected;
        final SppPrinter transport=new SppPrinter();
        active=transport;busy=true;show("Connecting to selected printer…");
        worker.execute(()->{
            SppPrinter.Result result;
            try{result=transport.send(adapter,device,ReceiptRaster.encode(ReceiptRaster.WIDTH,height,pixels));}
            catch(RuntimeException e){result=SppPrinter.Result.NOT_SENT;}
            final SppPrinter.Result outcome=result;
            runOnUiThread(()->{
                if(isDestroyed()||active!=transport)return;
                active=null;busy=false;
                if(sample){
                    awaitingTestConfirmation=outcome==SppPrinter.Result.SUBMITTED&&foreground;
                    physicallyVerified=false;
                }
                if(outcome==SppPrinter.Result.SUBMITTED)
                    show(sample?"TEST sent. Check paper and confirm only if it printed correctly; data submission is not print confirmation.":"Receipt sent to the printer connection. Check the paper; no automatic retry.");
                else if(outcome==SppPrinter.Result.UNCERTAIN){
                    show("Print outcome uncertain. Check paper before choosing to print again; no automatic retry.");
                }else{
                    show("No receipt bytes submitted. Check pairing, Bluetooth permission, printer power and SPP compatibility; reconnect and test again.");
                }
            });
        });
    }

    @Override protected void onResume(){super.onResume();foreground=true;refresh();}
    @Override protected void onPause(){foreground=false;if(active!=null)active.abort();super.onPause();}
    @Override protected void onStop(){discard();refresh();super.onStop();}
    @Override protected void onDestroy(){if(active!=null)active.abort();discard();worker.shutdownNow();super.onDestroy();}
}
