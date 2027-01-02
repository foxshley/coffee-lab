defmodule CoffeeLab.WebAuth.BrowserProfileTest do
  use ExUnit.Case, async: true
  alias CoffeeLab.WebAuth.BrowserProfile

  test "recognizes coarse labels without persisting versions or raw device details" do
    for {agent, browser, os} <- [
          {"Mozilla/5.0 (Macintosh; Intel Mac OS X) Chrome/159 Safari/537.36", "Chrome", "macOS"},
          {"Mozilla/5.0 (Windows NT 10.0) Chrome/159 Safari/537.36 Edg/159", "Edge", "Windows"},
          {"Mozilla/5.0 (Android; Mobile) Firefox/159", "Firefox", "Android"},
          {"Mozilla/5.0 (iPhone; CPU iPhone OS 19) Version/19 Safari/604.1", "Safari", "iOS"},
          {"Mozilla/5.0 (X11; CrOS) Chrome/159", "Chrome", "ChromeOS"},
          {"Mozilla/5.0 (X11; Linux x86_64) Chromium/159", "Chromium", "Linux"}
        ] do
      assert BrowserProfile.from_headers([agent]) == %{browser: browser, operating_system: os}
    end
  end

  test "missing, ambiguous, oversized and unknown headers remain unknown" do
    for headers <- [
          [],
          ["unknown-device"],
          ["Chrome/1", "Firefox/2"],
          [String.duplicate("a", 1025) <> "Chrome/1"]
        ] do
      assert BrowserProfile.from_headers(headers) == %{browser: nil, operating_system: nil}
    end
  end
end
