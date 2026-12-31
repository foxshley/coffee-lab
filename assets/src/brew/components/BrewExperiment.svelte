<script lang="ts">
  import { experimentSaveIssue, type ExperimentChange } from '../state/brew-experiment';

  interface Props {
    revision: number;
    copyOnly: boolean;
    changes: ExperimentChange[];
    exit: () => void;
  }

  let { revision, copyOnly, changes, exit }: Props = $props();
</script>

<details class="brew-details brew-experiment" id="brew-experiment" open>
  <summary>One-change experiment · Revision {revision}</summary>
  <section class="brew-detail-body brew-inspector" aria-label="Experiment changes">
    <p class="brew-help">
      Change one brewing parameter. The comparison uses what was planned in revision {revision}, not
      its measured results.
    </p>
    {#if copyOnly}
      <p class="brew-help">A newer revision exists. Save this experiment as a separate recipe.</p>
    {/if}
    {#if changes.length}
      <dl class="experiment-changes">
        {#each changes as change (change.label)}
          <div>
            <dt>{change.label}</dt>
            <dd>{change.before} → {change.after}</dd>
          </div>
        {/each}
      </dl>
    {/if}
    <p class="brew-help" role="status">
      {experimentSaveIssue(changes) ?? 'Ready to save one change.'}
    </p>
    <button type="button" class="library-button library-quiet" onclick={exit}>
      Exit experiment mode
    </button>
  </section>
</details>

<style>
  .brew-experiment {
    grid-column: 1 / -1;
    width: 100%;
  }

  .brew-inspector {
    display: grid;
    max-height: min(24dvh, 14rem);
    gap: 0.5rem;
    overflow: auto;
    overscroll-behavior: contain;
  }

  .experiment-changes {
    display: grid;
    gap: 0.5rem;
  }

  .experiment-changes dt {
    font-weight: 600;
  }

  .experiment-changes dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
</style>
