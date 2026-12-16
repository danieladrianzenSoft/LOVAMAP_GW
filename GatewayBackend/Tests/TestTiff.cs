using BitMiracle.LibTiff.Classic;

namespace Tests;

public static class TestTiff
{
    /// <summary>A small 3D image with one channel.</summary>
    public static byte[] Create(int pages = 3, int size = 8)
    {
        var path = Path.GetTempFileName();
        try
        {
            using (var tif = Tiff.Open(path, "w"))
                for (var page = 0; page < pages; page++)
                {
                    tif.SetField(TiffTag.IMAGEWIDTH, size);
                    tif.SetField(TiffTag.IMAGELENGTH, size);
                    tif.SetField(TiffTag.SAMPLESPERPIXEL, 1);
                    tif.SetField(TiffTag.BITSPERSAMPLE, 8);
                    tif.SetField(TiffTag.PHOTOMETRIC, Photometric.MINISBLACK);
                    tif.SetField(TiffTag.ROWSPERSTRIP, size);
                    for (var row = 0; row < size; row++) tif.WriteScanline(new byte[size], row);
                    tif.WriteDirectory();
                }
            return File.ReadAllBytes(path);
        }
        finally { File.Delete(path); }
    }
}
