defmodule CoffeeLabWeb.OwnerRetryRouteTest do
  use ExUnit.Case, async: true

  alias CoffeeLabWeb.OwnerRetryRoute

  test "request, navigation and stored retry routes retain view state with canonical encoding" do
    for {route, expected} <- [
          {"/brew?new=1", "/brew?new=1"},
          {"/brew/weekday-pour/1?experiment=1", "/brew/weekday-pour/1?experiment=1"},
          {"/recipes?q=Kenya%20AA&trash=1", "/recipes?q=Kenya+AA&trash=1"},
          {"/recipes/weekday-pour?revision=1&compare=2&logs_1=3&logs_2=2",
           "/recipes/weekday-pour?compare=2&logs_1=3&logs_2=2&revision=1"}
        ] do
      url = "https://coffee-lab-example.onrender.com" <> route

      assert OwnerRetryRoute.from_request(Plug.Test.conn(:get, url)) == expected
      assert OwnerRetryRoute.from_navigation(url) == expected
      assert OwnerRetryRoute.from_session(expected) == expected
    end
  end

  test "retry never redirects externally or preserves unrelated query parameters" do
    for unsafe <- [
          "//evil.invalid",
          "https://evil.invalid/recipes",
          "/recipes/../account",
          "/recipes/%2F%2Fevil.invalid",
          "/auth/callback?code=secret"
        ] do
      assert OwnerRetryRoute.from_session(unsafe) == "/brew"
    end

    assert OwnerRetryRoute.from_session("/recipes?next=https://evil.invalid&code=secret&trash=1") ==
             "/recipes?trash=1"

    assert OwnerRetryRoute.from_session("/brew?slug=other&revision=2&new=1&experiment=1") ==
             "/brew?new=1"

    assert OwnerRetryRoute.from_session("/brew/weekday-pour/1?new=1&experiment=1&revision=2") ==
             "/brew/weekday-pour/1?experiment=1"

    for path <- ["/timer", "/timer/weekday-pour/1", "/catalog", "/account"] do
      assert OwnerRetryRoute.from_session(path <> "?new=1&revision=1&trash=1") == path
    end
  end

  test "duplicate and structured parameter names cannot pick an arbitrary value" do
    assert OwnerRetryRoute.from_session("/brew?new=1&new=0") == "/brew"
    assert OwnerRetryRoute.from_session("/brew?new=1&%6Eew=1") == "/brew"

    assert OwnerRetryRoute.from_request(
             Plug.Test.conn(:get, "/recipes?q=first&q%5B%5D=second&trash=1")
           ) ==
             "/recipes?trash=1"

    assert OwnerRetryRoute.from_session(
             "/recipes/weekday-pour?revision=1&revision=2&compare=3&logs_3=2"
           ) == "/recipes/weekday-pour?compare=3&logs_3=2"
  end

  test "retry values are bounded, canonical and valid for their intended control" do
    assert OwnerRetryRoute.from_session("/recipes/weekday-pour?revision=2147483648&compare=-2") ==
             "/recipes/weekday-pour"

    assert OwnerRetryRoute.from_session(
             "/recipes/weekday-pour?revision=01&logs_1=100001&logs_2=0"
           ) ==
             "/recipes/weekday-pour"

    assert OwnerRetryRoute.from_session(
             "/recipes/weekday-pour?revision=1&logs_1=2&logs_2=3&logs_3=4"
           ) ==
             "/recipes/weekday-pour?revision=1"

    assert OwnerRetryRoute.from_session("/recipes?q=%00unsafe&trash=1") == "/recipes?trash=1"
    assert OwnerRetryRoute.from_session("/recipes?q=%FF&trash=1") == "/recipes?trash=1"
    assert OwnerRetryRoute.from_session("/recipes?q=" <> String.duplicate("a", 121)) == "/recipes"

    assert OwnerRetryRoute.from_session("/recipes?q=" <> String.duplicate("a", 2049)) ==
             "/recipes"

    assert OwnerRetryRoute.from_session("/recipes?q=Kopi%20%26%20Teh") ==
             "/recipes?q=Kopi+%26+Teh"
  end
end
