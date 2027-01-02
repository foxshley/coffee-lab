defmodule CoffeeLab.WebAuth.PasskeySnapshotTest do
  use ExUnit.Case, async: true
  alias CoffeeLab.WebAuth.PasskeySnapshot

  @verified ~U[2027-01-02 10:00:00Z]
  @attempted ~U[2027-01-02 10:16:00Z]
  @summaries [%{"created_on" => "2026-12-01", "device_type" => "multi_device"}]

  test "never checked, unavailable and a successfully verified zero are distinct" do
    assert PasskeySnapshot.status(nil, nil, nil, nil) == :never_checked
    assert PasskeySnapshot.status(nil, nil, @attempted, nil) == {:unavailable, @attempted}
    assert PasskeySnapshot.status(0, [], @verified, nil) == {:checked, 0, [], @verified}

    snapshot = PasskeySnapshot.capture(0, [], @verified)

    assert PasskeySnapshot.status(nil, nil, @attempted, snapshot) ==
             {:stale, 0, [], @verified, @attempted}
  end

  test "a later failed attempt preserves the coherent last verified result" do
    snapshot = PasskeySnapshot.capture(1, @summaries, @verified)

    assert PasskeySnapshot.status(nil, nil, @attempted, snapshot) ==
             {:stale, 1, @summaries, @verified, @attempted}

    # An older worker may have succeeded after the stored snapshot. Its
    # complete legacy result carries its own timestamp, never the old date.
    assert PasskeySnapshot.status(2, [%{}, %{}], @attempted, snapshot) ==
             {:checked, 2, [%{}, %{}], @attempted}
  end

  test "a count with partial historical metadata remains a coherent verified snapshot" do
    snapshot = PasskeySnapshot.capture(2, @summaries, @verified)
    assert snapshot["count"] == 2
    assert snapshot["summaries"] == @summaries

    assert PasskeySnapshot.status(nil, nil, @attempted, snapshot) ==
             {:stale, 2, @summaries, @verified, @attempted}
  end

  test "unknown metadata, invalid counts and malformed snapshot time are not verified" do
    assert PasskeySnapshot.capture(1, [%{"credential_id" => "private"}], @verified) == nil
    assert PasskeySnapshot.capture(21, [], @verified) == nil
    assert PasskeySnapshot.capture(1, [%{}, %{}], @verified) == nil
    assert PasskeySnapshot.capture(1, [%{"created_on" => "2026-02-31"}], @verified) == nil

    assert PasskeySnapshot.status(nil, nil, @attempted, %{
             "count" => 0,
             "summaries" => [],
             "verified_at" => "bad"
           }) == {:unavailable, @attempted}

    assert PasskeySnapshot.status(2, [], nil, nil) == :unknown
  end
end
