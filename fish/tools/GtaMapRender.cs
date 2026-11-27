using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;

// Рендер векторної мінікарти GTA 5 (геометрія з minimap_*.ydd) поверх морської текстури (minimap_sea_*).
public static class GtaMap
{
    struct Tri { public float X0, Y0, X1, Y1, X2, Y2, Z; public int Color; }
    static List<Tri> tris;
    static Bitmap sea;              // склеєна морська текстура 2048×3072
    public static double SeaX0, SeaY0, SeaPxPerM;   // світові координати лівого верхнього кута морської текстури і масштаб

    public static string Load(string geomFile, string texDir)
    {
        tris = new List<Tri>();
        var zs = new SortedDictionary<float, int>();
        var colors = new Dictionary<int, int>();
        using (var br = new BinaryReader(File.OpenRead(geomFile)))
        {
            while (br.BaseStream.Position < br.BaseStream.Length)
            {
                int stride = br.ReadInt32(), vc = br.ReadInt32(), ic = br.ReadInt32();
                byte[] vb = br.ReadBytes(stride * vc);
                var idx = new ushort[ic];
                for (int i = 0; i < ic; i++) idx[i] = br.ReadUInt16();
                for (int i = 0; i + 2 < ic; i += 3)
                {
                    int a = idx[i] * stride, b = idx[i + 1] * stride, c = idx[i + 2] * stride;
                    var t = new Tri
                    {
                        X0 = BitConverter.ToSingle(vb, a), Y0 = BitConverter.ToSingle(vb, a + 4),
                        X1 = BitConverter.ToSingle(vb, b), Y1 = BitConverter.ToSingle(vb, b + 4),
                        X2 = BitConverter.ToSingle(vb, c), Y2 = BitConverter.ToSingle(vb, c + 4),
                        Z = (BitConverter.ToSingle(vb, a + 8) + BitConverter.ToSingle(vb, b + 8) + BitConverter.ToSingle(vb, c + 8)) / 3f,
                        Color = BitConverter.ToInt32(vb, a + 12),  // D3DCOLOR: B,G,R,A у пам'яті = 0xAARRGGBB
                    };
                    tris.Add(t);
                    float zr = (float)Math.Round(t.Z, 2);
                    int n; zs.TryGetValue(zr, out n); zs[zr] = n + 1;
                    colors.TryGetValue(t.Color, out n); colors[t.Color] = n + 1;
                }
            }
        }
        // вода (шар Z≈-12) у файлах бежева — у грі шейдер малює її сіро-блакитною: перераховуємо за яскравістю
        for (int i = 0; i < tris.Count; i++)
        {
            var t = tris[i];
            if (t.Z < -1) { t.Color = WaterColor(t.Color); tris[i] = t; }
        }
        // нижні шари першими
        tris.Sort((p, q) => p.Z.CompareTo(q.Z));

        sea = new Bitmap(2048, 3072, PixelFormat.Format32bppArgb);
        using (var g = Graphics.FromImage(sea))
        {
            for (int r = 0; r < 3; r++) for (int c = 0; c < 2; c++)
            {
                string f = Path.Combine(texDir, "minimap_sea_" + r + "_" + c + ".png");
                using (var img = Image.FromFile(f)) g.DrawImage(img, c * 1024, r * 1024, 1024, 1024);
            }
        }
        var sb = new System.Text.StringBuilder();
        sb.AppendLine("tris=" + tris.Count);
        sb.Append("z levels: "); foreach (var kv in zs) sb.Append(kv.Key + ":" + kv.Value + " "); sb.AppendLine();
        sb.Append("top colors: ");
        var cl = new List<KeyValuePair<int, int>>(colors); cl.Sort((p, q) => q.Value.CompareTo(p.Value));
        for (int i = 0; i < Math.Min(14, cl.Count); i++) sb.Append(((uint)cl[i].Key).ToString("X8") + ":" + cl[i].Value + " ");
        return sb.ToString();
    }

    public static Bitmap SeaImage() { return sea; }

    // Палітра води: глибоко → мілко. Кінці підібрані під мінікарту гри (#384951 відкрите море, майже білий біля берега).
    public static int DeepR = 0x5b, DeepG = 0x6f, DeepB = 0x79, ShallowR = 0xe2, ShallowG = 0xe8, ShallowB = 0xeb;
    public static double LDeep = 105, LShallow = 222;
    static int WaterColor(int argb)
    {
        int r = (argb >> 16) & 255, g = (argb >> 8) & 255, b = argb & 255;
        double L = (r + g + b) / 3.0, t = (L - LDeep) / (LShallow - LDeep);
        if (t < 0) t = 0; if (t > 1) t = 1;
        int R = (int)(DeepR + (ShallowR - DeepR) * t), G = (int)(DeepG + (ShallowG - DeepG) * t), B = (int)(DeepB + (ShallowB - DeepB) * t);
        return unchecked((int)0xFF000000) | (R << 16) | (G << 8) | B;
    }

    /// Рендер із суперсемплінгом ss×: без шва між трикутниками і з гладкими краями.
    public static Bitmap Render(double wx0, double wy0, double pxPerM, int w, int h, int ss)
    {
        if (ss <= 1) return RenderChunk(wx0, wy0, pxPerM, w, h, true, true);
        using (var big = RenderChunk(wx0, wy0, pxPerM * ss, w * ss, h * ss, true, true))
        {
            var bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb);
            using (var g = Graphics.FromImage(bmp))
            {
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                using (var ia = new ImageAttributes()) { ia.SetWrapMode(WrapMode.TileFlipXY); g.DrawImage(big, new Rectangle(0, 0, w, h), 0, 0, big.Width, big.Height, GraphicsUnit.Pixel, ia); }
            }
            return bmp;
        }
    }

    /// Рендер прямокутника світу. (wx0, wy0) — світові X/Y лівого верхнього кута, pxPerM — пікселів на метр.
    public static Bitmap RenderChunk(double wx0, double wy0, double pxPerM, int w, int h, bool drawSea, bool drawVector)
    {
        var bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb);
        using (var g = Graphics.FromImage(bmp))
        {
            g.Clear(Color.FromArgb(255, 0x38, 0x49, 0x51));
            if (drawSea)
            {
                g.InterpolationMode = InterpolationMode.HighQualityBilinear;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                // де лежить морська текстура в цьому шматку
                double sx = (SeaX0 - wx0) * pxPerM, sy = (wy0 - SeaY0) * pxPerM;
                double sw = sea.Width / SeaPxPerM * pxPerM, sh = sea.Height / SeaPxPerM * pxPerM;
                g.DrawImage(sea, new RectangleF((float)sx, (float)sy, (float)sw, (float)sh));
            }
            if (drawVector)
            {
                g.SmoothingMode = SmoothingMode.None;
                g.PixelOffsetMode = PixelOffsetMode.Half;
                double x1 = wx0 + w / pxPerM, y1 = wy0 - h / pxPerM;
                var pts = new PointF[3];
                var brushes = new Dictionary<int, SolidBrush>();
                foreach (var t in tris)
                {
                    float minx = Math.Min(t.X0, Math.Min(t.X1, t.X2)), maxx = Math.Max(t.X0, Math.Max(t.X1, t.X2));
                    float miny = Math.Min(t.Y0, Math.Min(t.Y1, t.Y2)), maxy = Math.Max(t.Y0, Math.Max(t.Y1, t.Y2));
                    if (maxx < wx0 || minx > x1 || maxy < y1 || miny > wy0) continue;
                    pts[0] = new PointF((float)((t.X0 - wx0) * pxPerM), (float)((wy0 - t.Y0) * pxPerM));
                    pts[1] = new PointF((float)((t.X1 - wx0) * pxPerM), (float)((wy0 - t.Y1) * pxPerM));
                    pts[2] = new PointF((float)((t.X2 - wx0) * pxPerM), (float)((wy0 - t.Y2) * pxPerM));
                    SolidBrush br;
                    if (!brushes.TryGetValue(t.Color, out br)) { br = new SolidBrush(Color.FromArgb(t.Color)); brushes[t.Color] = br; }
                    g.FillPolygon(br, pts);
                }
                foreach (var b in brushes.Values) b.Dispose();
            }
        }
        return bmp;
    }

    public static void SaveJpeg(Bitmap bmp, string file, long quality)
    {
        var enc = Array.Find(ImageCodecInfo.GetImageEncoders(), e => e.MimeType == "image/jpeg");
        var ps = new EncoderParameters(1); ps.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, quality);
        bmp.Save(file, enc, ps);
    }

    /// Повна піраміда тайлів: maxZ — найдетальніший рівень, сітка cols×rows тайлів 256 px, chunk — тайлів у шматку рендеру.
    public static string BuildTiles(string outDir, int maxZ, int cols, int rows, double pxPerM, int chunk, int ss, long quality)
    {
        Directory.CreateDirectory(outDir);
        int n = 0;
        for (int cy = 0; cy < rows; cy += chunk)
        for (int cx = 0; cx < cols; cx += chunk)
        {
            int tw = Math.Min(chunk, cols - cx), th = Math.Min(chunk, rows - cy);
            double wx0 = SeaX0 + cx * 256 / pxPerM, wy0 = SeaY0 - cy * 256 / pxPerM;
            using (var bmp = Render(wx0, wy0, pxPerM, tw * 256, th * 256, ss))
            {
                for (int ty = 0; ty < th; ty++) for (int tx = 0; tx < tw; tx++)
                using (var tile = bmp.Clone(new Rectangle(tx * 256, ty * 256, 256, 256), PixelFormat.Format24bppRgb))
                { SaveJpeg(tile, Path.Combine(outDir, maxZ + "_" + (cx + tx) + "_" + (cy + ty) + ".jpg"), quality); n++; }
            }
        }
        // нижчі рівні: кожен тайл = 2×2 тайли рівнем вище
        int c = cols, r = rows;
        for (int z = maxZ - 1; z >= 0; z--)
        {
            int nc = (c + 1) / 2, nr = (r + 1) / 2;
            for (int y = 0; y < nr; y++) for (int x = 0; x < nc; x++)
            using (var tile = new Bitmap(256, 256, PixelFormat.Format24bppRgb))
            using (var g = Graphics.FromImage(tile))
            {
                g.Clear(Color.FromArgb(255, 0x38, 0x49, 0x51));
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                for (int dy = 0; dy < 2; dy++) for (int dx = 0; dx < 2; dx++)
                {
                    string f = Path.Combine(outDir, (z + 1) + "_" + (x * 2 + dx) + "_" + (y * 2 + dy) + ".jpg");
                    if (!File.Exists(f)) continue;
                    using (var child = Image.FromFile(f)) g.DrawImage(child, new Rectangle(dx * 128, dy * 128, 128, 128));
                }
                SaveJpeg(tile, Path.Combine(outDir, z + "_" + x + "_" + y + ".jpg"), quality); n++;
            }
            c = nc; r = nr;
        }
        return "tiles=" + n;
    }
}
