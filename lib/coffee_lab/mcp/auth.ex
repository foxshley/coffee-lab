defmodule CoffeeLab.MCP.Auth do
  @moduledoc "Local resource-server configuration. Only an external issuer may issue JWT access tokens."
  @read "recipes:read"
  @write "recipes:write"

  def scopes, do: [@read, @write]

  def config! do
    case System.get_env("COFFEE_LAB_MCP_AUTH_MODE", "dev") do
      "dev" ->
        unless not CoffeeLab.MCP.Listener.cloud_enabled?() and
                 Application.get_env(:coffee_lab, :mcp_dev_token_allowed, false) and
                 CoffeeLab.MCP.Listener.valid_token?(System.get_env("COFFEE_LAB_MCP_TOKEN")) do
          raise "Local dev MCP requires an allowed environment and a 64-character hexadecimal token"
        end

        [
          resource: "http://127.0.0.1:#{System.get_env("COFFEE_LAB_MCP_PORT", "4317")}/mcp",
          authorization_servers: [],
          scopes_supported: scopes(),
          validator: {CoffeeLab.MCP.DevToken, []}
        ]

      "oauth" ->
        issuer = https_uri!("COFFEE_LAB_MCP_ISSUER")
        resource = https_uri!("COFFEE_LAB_MCP_RESOURCE")
        owner = required!("COFFEE_LAB_MCP_OWNER_SUB")
        client_id = required!("COFFEE_LAB_MCP_CLIENT_ID")
        path = required!("COFFEE_LAB_MCP_JWKS_FILE")
        keys = load_keys!(path)

        [
          resource: resource,
          authorization_servers: [issuer],
          scopes_supported: scopes(),
          validator:
            {CoffeeLab.MCP.JWTValidator,
             [issuer: issuer, owner: owner, client_id: client_id, keys: keys]}
        ]

      _ ->
        raise "Unknown MCP authentication mode"
    end
  end

  def allowed?(frame, scope), do: Anubis.Server.Frame.has_all_scopes?(frame, [scope])

  def required_scope("save_recipe"), do: @write
  def required_scope(name) when name in ["list_recipes", "get_recipe"], do: @read
  def required_scope(_), do: nil

  def metadata_path(resource) do
    "/.well-known/oauth-protected-resource" <> (URI.parse(resource).path || "")
  end

  # Tunnel discovery happens on loopback; the resource/audience in PRMD remains canonical.
  def transport_metadata_path, do: "/.well-known/oauth-protected-resource/mcp"

  def transport_metadata_url do
    case CoffeeLabWeb.OwnerAccess.mode() do
      {:cloud, origin, _host, _digest} ->
        origin <> transport_metadata_path()

      _ ->
        port = String.to_integer(System.get_env("COFFEE_LAB_MCP_PORT", "4317"))
        "http://127.0.0.1:#{port}#{transport_metadata_path()}"
    end
  end

  defp required!(name) do
    case System.get_env(name) do
      value when is_binary(value) and byte_size(value) > 0 and byte_size(value) <= 4096 -> value
      _ -> raise "Missing or invalid MCP setting: #{name}"
    end
  end

  defp https_uri!(name) do
    value = required!(name)
    uri = URI.parse(value)

    unless uri.scheme == "https" and is_binary(uri.host) and uri.host != "" and
             is_nil(uri.userinfo) and is_nil(uri.fragment) and is_nil(uri.query) and
             not Regex.match?(~r/[\s"\\]/u, value) do
      raise "Invalid HTTPS MCP setting: #{name}"
    end

    value
  end

  defp load_keys!(path) do
    with {:ok, stat} <- File.stat(path),
         true <- stat.type == :regular and stat.size <= 64_000,
         {:ok, body} <- File.read(path),
         {:ok, %{"keys" => keys}} <- Jason.decode(body),
         true <- is_list(keys) and keys != [] and length(keys) <= 16,
         true <- Enum.all?(keys, &valid_public_key?/1),
         true <- length(Enum.uniq_by(keys, & &1["kid"])) == length(keys) do
      Map.new(keys, &{&1["kid"], JOSE.JWK.from_map(&1)})
    else
      _ -> raise "MCP JWKS must contain distinct public RSA signing keys"
    end
  rescue
    _ -> raise "MCP JWKS could not be loaded or validated"
  end

  defp valid_public_key?(%{"kty" => "RSA", "kid" => kid, "n" => n, "e" => e} = key)
       when is_binary(kid) and kid != "" and is_binary(n) and is_binary(e) do
    allowed = ~w(kty kid n e alg use key_ops)

    with true <- Enum.all?(Map.keys(key), &(&1 in allowed)),
         true <- Map.get(key, "alg", "RS256") == "RS256",
         true <- Map.get(key, "use", "sig") == "sig",
         true <- Map.get(key, "key_ops", ["verify"]) == ["verify"],
         {:ok, modulus} <- Base.url_decode64(n, padding: false),
         true <- byte_size(modulus) >= 256 and byte_size(modulus) <= 512,
         true <- :binary.first(modulus) >= 128,
         {:ok, exponent} <- Base.url_decode64(e, padding: false),
         true <- :binary.decode_unsigned(exponent) == 65_537 do
      true
    else
      _ -> false
    end
  end

  defp valid_public_key?(_), do: false
end
