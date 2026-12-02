declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
    BUCKET?: R2Bucket;
    // Publicação própria na Cloudflare (veja docs/CLOUDFLARE_DEPLOY.md).
    ORBITA_AUTH?: string;
    ORBITA_SESSION_SECRET?: string;
    ORBITA_ALLOWED_EMAILS?: string;
    GOOGLE_CLIENT_ID?: string;
    GOOGLE_CLIENT_SECRET?: string;
    GOOGLE_REDIRECT_URI?: string;
    GOOGLE_TOKEN_ENCRYPTION_KEY?: string;
  }
}
