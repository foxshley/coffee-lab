defmodule CoffeeLab.ApplicationVersionTest do
  use ExUnit.Case, async: true

  test "application versions agree across OTP, MCP and the web package" do
    version = :coffee_lab |> Application.spec(:vsn) |> to_string()
    package = "assets/package.json" |> File.read!() |> Jason.decode!()
    lock = "assets/package-lock.json" |> File.read!() |> Jason.decode!()

    assert {:ok, _version} = Version.parse(version)
    assert CoffeeLab.MCP.Server.server_info()["version"] == version
    assert package["version"] == version
    assert lock["version"] == version
    assert lock["packages"][""]["version"] == version
  end
end
