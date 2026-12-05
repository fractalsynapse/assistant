import * as oidc from 'openid-client';
import type { IdentityAdapter } from './plugin.js';

export interface KeycloakOptions { issuer: string; client: string; secret: string; redirect: string }

export class KeycloakIdentity implements IdentityAdapter {
  private constructor(private readonly config: oidc.Configuration, private readonly redirect: string) {}

  static async discover({ issuer, client, secret, redirect }: KeycloakOptions): Promise<KeycloakIdentity> {
    const url = new URL(issuer);
    if (url.protocol !== 'https:' || url.href !== issuer || url.username || url.password || url.search || url.hash ||
        !/\/realms\/[^/]+$/.test(url.pathname)) throw new Error('Configure the exact HTTPS Keycloak realm issuer');
    const config = await oidc.discovery(url, client, { id_token_signed_response_alg: 'RS256' },
      oidc.ClientSecretBasic(secret), { execute: [oidc.enableNonRepudiationChecks], timeout: 10 });
    const metadata = config.serverMetadata();
    if (metadata.issuer !== issuer || !metadata.code_challenge_methods_supported?.includes('S256')) {
      throw new Error('The realm must advertise its exact issuer and S256 PKCE');
    }
    for (const value of [metadata.authorization_endpoint, metadata.token_endpoint, metadata.jwks_uri]) {
      if (!value || new URL(value).protocol !== 'https:') throw new Error('The realm must advertise HTTPS OIDC endpoints');
    }
    config.timeout = 10;
    return new KeycloakIdentity(config, redirect);
  }

  async authorization(state: string) {
    const verifier = oidc.randomPKCECodeVerifier();
    const nonce = oidc.randomNonce();
    const url = oidc.buildAuthorizationUrl(this.config, {
      redirect_uri: this.redirect, response_type: 'code', scope: 'openid', state, nonce,
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier), code_challenge_method: 'S256',
    });
    return { url: url.href, verify: verifier + ' ' + nonce };
  }

  async subject(callback: URL, verify: string, state: string): Promise<string | undefined> {
    const [verifier, nonce] = verify.split(' ');
    if (!verifier || !nonce) return;
    try {
      const token = await oidc.authorizationCodeGrant(this.config, callback, {
        expectedState: state, expectedNonce: nonce, pkceCodeVerifier: verifier, idTokenExpected: true,
      });
      return token.claims()?.sub;
    } catch {
      // Upstream errors can include sensitive authorization details.
      return undefined;
    }
  }
}
