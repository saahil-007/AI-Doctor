/**
 * Compress and downscale mobile camera medicine strip photos on the client
 * so tiny printed salt composition text stays crisp while staying well under
 * Vercel's 4.5MB serverless payload limit.
 */
export async function compressMedicineImage(
  file: File,
  maxDimension = 1600,
  quality = 0.86
): Promise<{ dataUrl: string; mimeType: string }> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read selected image file."));
    reader.readAsDataURL(file);
  });

  // Skip canvas re-encoding for small PNG/JPEG images (< 350KB) to preserve original crispness
  if (file.size > 0 && file.size < 350 * 1024 && /^image\/(jpeg|jpg|png|webp)$/i.test(file.type)) {
    return { dataUrl: rawDataUrl, mimeType: file.type || "image/jpeg" };
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        let { width, height } = img;
        if (width > maxDimension || height > maxDimension) {
          if (width >= height) {
            height = Math.round((height * maxDimension) / width);
            width = maxDimension;
          } else {
            width = Math.round((width * maxDimension) / height);
            height = maxDimension;
          }
        }
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, width);
        canvas.height = Math.max(1, height);
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve({ dataUrl: rawDataUrl, mimeType: file.type || "image/jpeg" });
          return;
        }
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const compressed = canvas.toDataURL("image/jpeg", quality);
        resolve({ dataUrl: compressed, mimeType: "image/jpeg" });
      } catch {
        resolve({ dataUrl: rawDataUrl, mimeType: file.type || "image/jpeg" });
      }
    };
    img.onerror = () => {
      resolve({ dataUrl: rawDataUrl, mimeType: file.type || "image/jpeg" });
    };
    img.src = rawDataUrl;
  });
}
