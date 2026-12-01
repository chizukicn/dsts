type ImageMediaType = "image/jpeg" | "image/png" | "image/gif" | "image/webp";

export function parseImageDataURL(url: string): { mediaType: ImageMediaType; data: string } | undefined {
  const prefix = /^data:(image\/(?:jpeg|png|gif|webp));base64,/i.exec(url);
  if (!prefix) {
    return;
  }

  const data = url.slice(prefix[0].length);
  if (data.length === 0 || data.length % 4 !== 0 || !/^[a-z0-9+/]+={0,2}$/i.test(data)) {
    return;
  }
  return { mediaType: prefix[1].toLowerCase() as ImageMediaType, data };
}
