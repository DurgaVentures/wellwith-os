package in.wellwithkarnataka.printer;

import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothSocket;
import java.io.IOException;
import java.io.OutputStream;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

/** Experimental SPP transport. Never retries automatically; never interprets a send as proof of printing. */
final class SppPrinter {
    private static final UUID SPP=UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");
    private static final int CONNECT_SECONDS=15, WRITE_SECONDS=45;
    enum Result { SUBMITTED, NOT_SENT, UNCERTAIN }
    private final AtomicReference<BluetoothSocket> current = new AtomicReference<>();
    private final AtomicBoolean cancelled = new AtomicBoolean(false);
    private final AtomicBoolean running = new AtomicBoolean(false);
    // Both connect() and write() block. Deadline/abort close the socket from another thread.
    private final ScheduledExecutorService deadlines=Executors.newSingleThreadScheduledExecutor();

    @SuppressLint("MissingPermission") // Activity verifies BLUETOOTH_CONNECT; permissions can still be revoked, handled below.
    Result send(BluetoothAdapter adapter, BluetoothDevice device, List<byte[]> packets) {
        if(!running.compareAndSet(false,true)) return Result.NOT_SENT;
        BluetoothSocket socket=null;
        ScheduledFuture<?> alarm=null;
        boolean attempted=false;
        AtomicBoolean timedOut=new AtomicBoolean(false);
        try {
            if(cancelled.get() || adapter==null || device==null || !adapter.isEnabled() ||
               device.getBondState()!=BluetoothDevice.BOND_BONDED || !adapter.getBondedDevices().contains(device))
                return Result.NOT_SENT;
            if(packets==null||packets.isEmpty()) return Result.NOT_SENT;
            socket=device.createRfcommSocketToServiceRecord(SPP); // no insecure/reflection fallback
            current.set(socket);
            if(cancelled.get()) return Result.NOT_SENT;
            final BluetoothSocket active=socket;
            alarm=deadlines.schedule(()->{timedOut.set(true);close(active);},CONNECT_SECONDS,TimeUnit.SECONDS);
            socket.connect();
            alarm.cancel(false);
            if(timedOut.get()||cancelled.get()) return Result.NOT_SENT;
            OutputStream out=socket.getOutputStream();
            alarm=deadlines.schedule(()->{timedOut.set(true);close(active);},WRITE_SECONDS,TimeUnit.SECONDS);
            for(byte[] packet:packets) {
                if(cancelled.get()||timedOut.get()) return attempted ? Result.UNCERTAIN : Result.NOT_SENT;
                attempted=true;
                out.write(packet);
                // Cap each transfer and give a low-cost printer's buffer time to drain.
                Thread.sleep(25);
            }
            out.flush();
            return timedOut.get()||cancelled.get() ? Result.UNCERTAIN : Result.SUBMITTED;
        } catch(IOException|RuntimeException e) {
            return attempted ? Result.UNCERTAIN : Result.NOT_SENT;
        } catch(InterruptedException e) {
            Thread.currentThread().interrupt();
            return attempted ? Result.UNCERTAIN : Result.NOT_SENT;
        } finally {
            if(alarm!=null) alarm.cancel(false);
            current.compareAndSet(socket,null);close(socket);running.set(false);
            deadlines.shutdownNow();
        }
    }

    void abort() { cancelled.set(true); close(current.get()); }
    private static void close(BluetoothSocket socket) {
        if(socket!=null) try { socket.close(); } catch(IOException|SecurityException ignored) { }
    }
}
