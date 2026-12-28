package in.wellwithkarnataka.printer;

import java.util.ArrayList;
import java.util.List;

/** Local monochrome 384-dot ESC/POS GS v 0 raster. Actual printer support must be tested. */
public final class ReceiptRaster {
    public static final int WIDTH = 384;
    public static final int MAX_HEIGHT = 4096;
    public static final int MAX_PNG_BYTES = 2 * 1024 * 1024;
    private static final int STRIPE_ROWS = 24;
    private ReceiptRaster() {}

    /** Check signature and IHDR bounds before any Bitmap allocation. */
    public static int validatePngHeader(byte[] png) {
        if (png == null || png.length < 33 || png.length > MAX_PNG_BYTES)
            throw new IllegalArgumentException("Receipt PNG size is invalid.");
        int[] sig = {137,80,78,71,13,10,26,10};
        for (int i=0;i<sig.length;i++) if ((png[i]&255)!=sig[i])
            throw new IllegalArgumentException("Only PNG receipt images are supported.");
        if (u32(png,8)!=13 || png[12]!='I'||png[13]!='H'||png[14]!='D'||png[15]!='R')
            throw new IllegalArgumentException("Receipt PNG header is invalid.");
        long w=u32(png,16), h=u32(png,20);
        if (w!=WIDTH || h<1 || h>MAX_HEIGHT)
            throw new IllegalArgumentException("Receipt must be exactly 384 pixels wide and at most 4096 pixels high.");
        return (int)h;
    }

    private static long u32(byte[] b,int off) {
        long n=0; for(int i=off;i<off+4;i++) n=(n<<8)|(b[i]&255); return n;
    }

    public static List<byte[]> encode(int width, int height, int[] argb) {
        if (width != WIDTH || height < 1 || height > MAX_HEIGHT ||
            argb == null || argb.length != width * height)
            throw new IllegalArgumentException("Receipt does not fit 58 mm.");
        List<byte[]> packets = new ArrayList<>();
        packets.add(new byte[]{0x1b, 0x40});
        int stride = WIDTH / 8;
        for (int y=0; y<height; y+=STRIPE_ROWS) {
            int rows=Math.min(STRIPE_ROWS,height-y);
            byte[] packet=new byte[8+stride*rows];
            // GS v 0: normal density, width in bytes, height in dots, little endian.
            packet[0]=0x1d; packet[1]=0x76; packet[2]=0x30; packet[3]=0;
            packet[4]=(byte)stride; packet[5]=0; packet[6]=(byte)rows; packet[7]=0;
            for(int row=0;row<rows;row++) for(int x=0;x<WIDTH;x++) {
                int color=argb[(y+row)*WIDTH+x];
                int a=(color>>>24)&255,r=(color>>>16)&255,g=(color>>>8)&255,b=color&255;
                // Composite transparency over white; do not invert ordinary receipt images.
                int luma=(299*r+587*g+114*b)/1000;
                int onWhite=(luma*a+255*(255-a))/255;
                if(onWhite<180) packet[8+row*stride+(x>>>3)] |= (byte)(0x80 >>> (x&7));
            }
            packets.add(packet);
        }
        packets.add(new byte[]{10,10,10}); // Manual tear only; no cutter or cash-drawer pulse.
        return packets;
    }
}
