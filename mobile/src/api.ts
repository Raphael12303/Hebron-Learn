const API_BASE = process.env.EXPO_PUBLIC_API_URL || 'http://localhost:3000';

let mobileToken: string | null = null;

export function setMobileToken(token: string | null) {
  mobileToken = token;
}

export async function mobileFetch<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (mobileToken) {
    headers.Authorization = `Bearer ${mobileToken}`;
  }
  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data as T;
}
