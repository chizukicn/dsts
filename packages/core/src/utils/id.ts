export type IdGenerator = () => string;

export function createIdGenerator({
  prefix,
  size = 16,
  alphabet = "0123456789abcdefghijklmnopqrstuvwxyz",
  separator = "-"
}: {
  prefix?: string;
  separator?: string;
  size?: number;
  alphabet?: string;
} = {}): IdGenerator {
  const alphabetLength = alphabet.length;
  if (alphabetLength < 2) {
    throw new TypeError("alphabet must contain at least 2 characters");
  }

  // Rejection sampling so the distribution stays uniform over the alphabet.
  const maxUnbiased = 256 - (256 % alphabetLength);

  const generator = (): string => {
    const chars = Array.from({ length: size });
    let i = 0;
    while (i < size) {
      const bytes = new Uint8Array(Math.min(size - i, 64));
      crypto.getRandomValues(bytes);
      for (const byte of bytes) {
        if (byte >= maxUnbiased) {
          continue;
        }
        chars[i++] = alphabet[byte % alphabetLength]!;
        if (i === size) {
          break;
        }
      }
    }
    return chars.join("");
  };

  if (prefix == null) {
    return generator;
  }

  // Prefix checking fails randomly if the separator can appear in the body.
  if (alphabet.includes(separator)) {
    throw new TypeError(
      `The separator "${separator}" must not be part of the alphabet "${alphabet}".`,
    );
  }

  return () => `${prefix}${separator}${generator()}`;
}

/** Tool-call / callback correlation id (`call-` + 16 alnum chars). */
export const generateCallId = createIdGenerator({ prefix: "call", size: 16 });
