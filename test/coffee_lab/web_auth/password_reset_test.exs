defmodule CoffeeLab.WebAuth.PasswordResetTest do
  use ExUnit.Case, async: true

  alias CoffeeLab.WebAuth.PasswordReset

  test "verification freshness includes exactly four minutes without extending the original deadline" do
    now = 10_000
    settings = %{email: "owner@example.invalid"}

    for age <- [0, 239, 240] do
      claims = %{"email" => settings.email, "auth_time" => now - age}

      assert PasswordReset.verification_expiry(settings, claims, now) ==
               DateTime.from_unix!(now - age + 300)
    end

    for age <- [-1, 241, 300] do
      claims = %{"email" => settings.email, "auth_time" => now - age}
      refute PasswordReset.verification_expiry(settings, claims, now)
    end
  end
end
