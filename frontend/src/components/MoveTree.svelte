<script lang="ts">
  import type { TreeNode } from '../core/analysis-tree';
  import { formatSanLine, plyOf } from '../core/moves';
  import { positionFromFen } from '../core/fen-key';

  interface Props {
    root: TreeNode;
    current: TreeNode;
    /** Bumped when the tree changes. */
    version: number;
    onselect: (node: TreeNode) => void;
  }
  let { root, current, version, onselect }: Props = $props();

  const rootPly = $derived(plyOf(positionFromFen(root.fen)));

  function plyOfNode(n: TreeNode): number {
    let d = 0;
    for (let x: TreeNode | undefined = n; x?.parent; x = x.parent) d++;
    return rootPly + d - 1;
  }

  function label(n: TreeNode, forceNumber: boolean): string {
    const ply = plyOfNode(n);
    if (ply % 2 === 0) return formatSanLine([n.san!], ply);
    return forceNumber ? formatSanLine([n.san!], ply) : n.san!;
  }
</script>

{#snippet line(start: TreeNode, first: boolean)}
  <!-- Main line from `start`, with variations of each node's siblings after it. -->
  <button class="mv" class:cur={start === current} onclick={() => onselect(start)} data-testid="tree-move">
    {label(start, first)}
  </button>
  {#if start.comment}<span class="comment">{start.comment}</span>{/if}
  {#if start.parent && start.parent.children[0] === start && start.parent.children.length > 1}
    {#each start.parent.children.slice(1) as v (v.id)}
      <span class="var">({@render line(v, true)})</span>
    {/each}
  {/if}
  {#if start.children[0]}
    {@render line(start.children[0], !!start.comment || (start.parent?.children.length ?? 0) > 1)}
  {/if}
{/snippet}

<div class="tree" data-testid="move-tree">
  {#key version}
    {#if root.children[0]}
      {@render line(root.children[0], true)}
    {:else}
      <span class="muted">Play a move on the board.</span>
    {/if}
  {/key}
</div>

<style>
  .tree {
    line-height: 1.9;
    font-size: 0.92rem;
  }
  .mv {
    display: inline;
    min-height: 0;
    padding: 0.1rem 0.3rem;
    border: none;
    background: none;
    border-radius: 5px;
    font-size: inherit;
  }
  .mv.cur {
    background: var(--accent);
    color: #fff;
  }
  .var {
    color: var(--muted);
  }
  .var .mv {
    color: var(--muted);
  }
  .comment {
    color: var(--tag-review);
    font-size: 0.85rem;
    margin: 0 0.25rem;
  }
  .muted {
    color: var(--muted);
  }
</style>
