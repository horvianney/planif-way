export interface ResolveShortLinkResponse {
  ok: boolean;
  lat?: number;
  lng?: number;
  label?: string;
  resolvedUrl?: string;
  error?: string;
}

export async function resolveShortMapsLink(url: string): Promise<ResolveShortLinkResponse> {
  try {
    const response = await fetch("/api/resolve-link", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ url }),
    });
    const data = (await response.json()) as ResolveShortLinkResponse;
    if (!response.ok || !data.ok || typeof data.lat !== "number" || typeof data.lng !== "number") {
      return {
        ok: false,
        error: data.error || "Impossible de résoudre ce lien court",
      };
    }
    return data;
  } catch {
    return {
      ok: false,
      error: "Connexion indisponible pour résoudre le lien court",
    };
  }
}
