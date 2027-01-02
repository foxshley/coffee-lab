defmodule CoffeeLab.WebAuth.OIDC do
  @moduledoc """
  Auth0-compatible OpenID Connect sign-in for the web owner.

  Assent handles authorization code exchange, PKCE, state, nonce and signature
  verification. The application separately restricts the authorized identity.
  """

  alias Assent.Strategy.OIDC, as: Strategy
  alias CoffeeLab.WebAuth.PasswordReset

  def authorize_url(settings, origin, purpose \\ :sign_in) do
    settings
    |> configuration(origin, purpose)
    |> Strategy.authorize_url()
  end

  def callback(settings, origin, session_params, query, purpose \\ :sign_in) do
    settings
    |> configuration(origin, purpose)
    |> Keyword.put(:session_params, session_params)
    |> Strategy.callback(query, __MODULE__)
  rescue
    _ -> {:error, :invalid_identity}
  end

  # Match the exact Subject rather than an email address or display name.
  # Additional typed checks reject malformed timestamps and future-issued tokens.
  def fetch_user(config, %{"id_token" => id_token}) do
    with true <- is_binary(id_token) and byte_size(id_token) <= 16_384,
         {:ok, %{claims: claims}} <- Strategy.validate_id_token(config, id_token),
         true <- valid_claims?(claims, config) do
      {:ok,
       %{
         "sub" => claims["sub"],
         "reset_authorized_until" => reset_expiry(config, claims),
         "recovery_email_verified" =>
           PasswordReset.email_verified(Keyword.get(config, :password_reset), claims)
       }}
    else
      _ -> {:error, :invalid_identity}
    end
  end

  def fetch_user(_, _), do: {:error, :invalid_identity}

  defp reset_expiry(config, claims) do
    settings = Keyword.get(config, :password_reset)

    case Keyword.fetch!(config, :purpose) do
      :sign_in -> PasswordReset.authorization_expiry(settings, claims)
      :password_verification -> PasswordReset.verification_expiry(settings, claims)
      :passkey_status -> nil
    end
  end

  defp valid_claims?(claims, config) do
    now = System.system_time(:second)
    client_id = Keyword.fetch!(config, :client_id)

    claims["sub"] == Keyword.fetch!(config, :owner_sub) and
      claims["iss"] == Keyword.fetch!(config, :base_url) and
      claims["aud"] in [client_id, [client_id]] and
      is_integer(claims["iat"]) and is_integer(claims["exp"]) and
      claims["iat"] <= now + 30 and claims["iat"] > now - 300 and
      claims["exp"] > now and claims["exp"] > claims["iat"] and
      valid_not_before?(claims, now)
  end

  defp valid_not_before?(%{"nbf" => nbf}, now), do: is_integer(nbf) and nbf <= now
  defp valid_not_before?(_, _), do: true

  defp configuration(settings, origin, purpose) do
    issuer = settings.issuer

    [
      base_url: issuer,
      client_id: settings.client_id,
      client_secret: settings.client_secret,
      owner_sub: settings.owner_sub,
      redirect_uri: origin <> "/auth/callback",
      client_authentication_method: :client_secret_post,
      code_verifier: true,
      nonce: true,
      authorization_params: authorization_params(settings, purpose),
      purpose: purpose,
      password_reset: Map.get(settings, :password_reset),
      id_token_signed_response_alg: "RS256",
      id_token_ttl_seconds: 300,
      jwt_adapter: Assent.JWTAdapter.JOSE,
      http_adapter: http_adapter(),
      json_library: Jason,
      # Auth0 endpoints have fixed paths. Pin them to the configured HTTPS
      # issuer rather than following arbitrary discovery metadata or redirects.
      openid_configuration: %{
        "issuer" => issuer,
        "authorization_endpoint" => issuer <> "authorize",
        "token_endpoint" => issuer <> "oauth/token",
        "jwks_uri" => issuer <> ".well-known/jwks.json"
      }
    ]
  end

  defp authorization_params(settings, :passkey_status) do
    [
      audience: settings.issuer <> "me/",
      scope: "read:me:authentication_methods",
      prompt: "none"
    ]
  end

  defp authorization_params(_settings, :password_verification),
    do: [max_age: PasswordReset.verification_max_age(), scope: "email"]

  defp authorization_params(%{password_reset: %{}}, :sign_in),
    do: [prompt: "login", max_age: 0, scope: "email"]

  defp authorization_params(_settings, :sign_in), do: [prompt: "login"]

  defp http_adapter do
    Application.get_env(
      :coffee_lab,
      :web_oidc_http_adapter,
      {Assent.HTTPAdapter.Httpc, autoredirect: false, connect_timeout: 5_000, timeout: 10_000}
    )
  end
end
