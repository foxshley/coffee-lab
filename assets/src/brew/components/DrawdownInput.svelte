<script lang="ts">
  import { untrack } from 'svelte';
  import { formatDrawdown, parseDrawdown } from '../state/pour-display';

  let {
    id,
    label,
    seconds = $bindable()
  }: { id: string; label: string; seconds: number | null } = $props();

  let text = $state('');

  // Recipe changes and templates update the input without interfering with
  // incomplete text while a user is editing.
  $effect(() => {
    const value = seconds;
    if (!Object.is(value, parseDrawdown(untrack(() => text)))) {
      text = formatDrawdown(value);
    }
  });

  function update(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    text = input.value;
    seconds = parseDrawdown(text);
  }

  function normalize() {
    if (seconds != null && Number.isFinite(seconds)) text = formatDrawdown(seconds);
  }
</script>

<label class="brew-field-label">
  {label} <span class="inspector-unit">(min:sec)</span>
  <input
    {id}
    class="brew-input inspector-reading"
    value={text}
    type="text"
    pattern="(?:[0-5]?[0-9]:[0-5][0-9]|60:00)"
    maxlength="5"
    placeholder="m:ss"
    oninput={update}
    onblur={normalize}
  />
</label>
