package in.wellwithkarnataka.printer;

import java.util.Arrays;
import java.util.List;

/** Plain Java test, no device/SDK, no production data. */
public final class ReceiptRasterTest {
    private static int checks;
    private static void require(boolean condition,String label){
        if(!condition)throw new AssertionError(label);checks++;
    }
    private static void reject(Runnable r,String label){
        try{r.run();throw new AssertionError("Expected rejection: "+label);}
        catch(IllegalArgumentException expected){checks++;}
    }
    private static byte[] header(int w,int h){
        byte[] b=new byte[33];
        byte[] sig={(byte)137,80,78,71,13,10,26,10};
        System.arraycopy(sig,0,b,0,8);b[11]=13;b[12]='I';b[13]='H';b[14]='D';b[15]='R';
        for(int i=0;i<4;i++){b[16+i]=(byte)(w >>> ((3-i)*8));b[20+i]=(byte)(h >>> ((3-i)*8));}
        return b;
    }
    public static void main(String[] args){
        require(ReceiptRaster.validatePngHeader(header(384,1))==1,"minimum size");
        require(ReceiptRaster.validatePngHeader(header(384,4096))==4096,"maximum size");
        reject(()->ReceiptRaster.validatePngHeader(header(383,10)),"width");
        reject(()->ReceiptRaster.validatePngHeader(header(384,0)),"zero");
        reject(()->ReceiptRaster.validatePngHeader(header(384,4097)),"height");
        reject(()->ReceiptRaster.validatePngHeader(header(384,-1)),"unsigned height");
        reject(()->ReceiptRaster.validatePngHeader(new byte[ReceiptRaster.MAX_PNG_BYTES+1]),"byte bound");
        reject(()->ReceiptRaster.validatePngHeader(new byte[33]),"signature");
        reject(()->ReceiptRaster.validatePngHeader(new byte[10]),"short");
        byte[] invalid=header(384,1);invalid[15]='X';reject(()->ReceiptRaster.validatePngHeader(invalid),"IHDR");
        int[] pixels=new int[384*25];Arrays.fill(pixels,0xffffffff);
        pixels[0]=0xff000000;pixels[7]=0xff000000;pixels[8]=0xff000000;
        pixels[9]=0x00000000;pixels[24*384+383]=0xff000000;
        List<byte[]> data=ReceiptRaster.encode(384,25,pixels);
        require(data.size()==4,"initialization, two stripes, feed");
        require(Arrays.equals(data.get(0),new byte[]{0x1b,0x40}),"initialization");
        require(Arrays.equals(Arrays.copyOf(data.get(1),8),new byte[]{0x1d,0x76,0x30,0,48,0,24,0}),"first stripe");
        require(data.get(1).length==8+48*24,"first stripe length");
        require((data.get(1)[8]&255)==0x81,"first and eighth bit");
        require((data.get(1)[9]&255)==0x80,"ninth bit and transparent white");
        require(data.get(2).length==56&&(data.get(2)[6]&255)==1,"last stripe");
        require((data.get(2)[55]&255)==1,"last dot");
        require(Arrays.equals(data.get(3),new byte[]{10,10,10}),"manual tear, no cutter");
        int[] blank=new int[384];Arrays.fill(blank,0xffffffff);
        byte[] raster=ReceiptRaster.encode(384,1,blank).get(1);
        for(int i=8;i<raster.length;i++)require(raster[i]==0,"white remains white");
        reject(()->ReceiptRaster.encode(384,2,new int[384]),"pixel count");
        reject(()->ReceiptRaster.encode(383,1,new int[383]),"no scaling");
        reject(()->ReceiptRaster.encode(384,4097,new int[1]),"height bound");
        System.out.println(checks+" receipt header/raster checks passed.");
    }
}
