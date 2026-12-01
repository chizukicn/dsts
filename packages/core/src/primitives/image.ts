import { schema } from "../signatures/schema";
import { parseImageDataURL } from "../utils/image";
import { defineClassType } from "./type";

type ImageRaw = string | { readonly url: string };

function normalizeImageUrl(url: string): string {
  if (parseImageDataURL(url)) {
    return url;
  }
  const parsed = new URL(url);
  if (!(parsed.protocol === "https:" || parsed.protocol === "http:") || parsed.username || parsed.password) {
    throw new TypeError("Image requires an HTTP(S) URL without credentials or a Base64 JPEG, PNG, GIF, or WebP data URL");
  }
  return url;
}

const ImageClass = class Image {
  readonly url: string;

  constructor(url: string) {
    this.url = normalizeImageUrl(url);
  }
};

export const Image = defineClassType(ImageClass, {
  // Wire/prompt JSON schema stays a plain string; runtime also accepts already-parsed
  // `{ url }` / Image values so nested modules (e.g. ReAct → Predict) can re-validate outputs.
  schema: schema.custom<ImageRaw, ImageRaw>({
    validate(value) {
      if (typeof value === "string") {
        return { value };
      }
      if (value instanceof ImageClass) {
        return { value: { url: value.url } };
      }
      if (value && typeof value === "object" && !Array.isArray(value) && typeof (value as { url?: unknown }).url === "string") {
        return { value: { url: (value as { url: string }).url } };
      }
      return { issues: [{ message: "Expected image URL string" }] };
    },
    jsonSchema: {
      input: () => ({ type: "string", description: "An attached image URL or Base64 data URL." }),
      output: () => ({ type: "string", description: "An attached image URL or Base64 data URL." })
    }
  }),
  parse(raw) {
    return new ImageClass(typeof raw === "string" ? raw : raw.url);
  },
  format({ url }) {
    return { type: "image", url };
  }
});
