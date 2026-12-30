defmodule CoffeeLab.MCP.JWTValidator do
  @moduledoc "Pinned public JWKS and RFC 9068 access-token claim checks; no self-issued credentials."
  @behaviour Anubis.Server.Authorization.Validator

  @impl true
  def validate_token(token, config) when is_binary(token) and byte_size(token) <= 16_384 do
    {__MODULE__, opts} = config.validator
    now = System.system_time(:second)

    with [header, _, _] <- String.split(token, "."),
         {:ok, protected} <- Base.url_decode64(header, padding: false),
         {:ok, %{"alg" => "RS256", "typ" => typ, "kid" => kid} = jws} <- Jason.decode(protected),
         true <- String.downcase(typ) in ["at+jwt", "application/at+jwt"],
         true <- Enum.all?(Map.keys(jws), &(&1 in ["alg", "typ", "kid"])),
         {:ok, key} <- Map.fetch(Keyword.fetch!(opts, :keys), kid),
         {true, %JOSE.JWT{fields: claims}, _} <- JOSE.JWT.verify_strict(key, ["RS256"], token),
         true <- valid_claims?(claims, config.resource, opts, now) do
      # Do not propagate untrusted optional or nested claims into the MCP frame.
      {:ok, Map.take(claims, ~w(sub aud scope exp iat client_id))}
    else
      _ -> {:error, :invalid_token}
    end
  rescue
    _ -> {:error, :invalid_token}
  end

  def validate_token(_, _), do: {:error, :invalid_token}

  defp valid_claims?(claims, resource, opts, now) do
    claims["iss"] == Keyword.fetch!(opts, :issuer) and
      claims["sub"] == Keyword.fetch!(opts, :owner) and
      claims["aud"] in [resource, [resource]] and
      is_integer(claims["iat"]) and is_integer(claims["exp"]) and
      claims["iat"] <= now and claims["exp"] > now and
      claims["exp"] > claims["iat"] and claims["exp"] - claims["iat"] <= 900 and
      valid_nbf?(claims, now) and
      is_binary(claims["jti"]) and claims["jti"] != "" and
      claims["client_id"] == Keyword.fetch!(opts, :client_id) and
      is_binary(claims["scope"]) and
      Enum.any?(
        String.split(claims["scope"], " ", trim: true),
        &(&1 in CoffeeLab.MCP.Auth.scopes())
      )
  end

  defp valid_nbf?(claims, now) do
    case Map.fetch(claims, "nbf") do
      :error -> true
      {:ok, nbf} -> is_integer(nbf) and nbf <= now
    end
  end
end

defmodule CoffeeLab.MCP.DevToken do
  @moduledoc false
  @behaviour Anubis.Server.Authorization.Validator

  @impl true
  def validate_token(candidate, config) do
    token = System.get_env("COFFEE_LAB_MCP_TOKEN")

    if Application.get_env(:coffee_lab, :mcp_dev_token_allowed, false) and
         CoffeeLab.MCP.Listener.valid_token?(token) and
         CoffeeLab.MCP.Listener.valid_token?(candidate) and
         Plug.Crypto.secure_compare(token, candidate) do
      {:ok,
       %{"sub" => "local-dev", "aud" => config.resource, "scope" => "recipes:read recipes:write"}}
    else
      {:error, :invalid_token}
    end
  end
end
