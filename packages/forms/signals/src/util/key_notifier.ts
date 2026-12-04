/**
 * @license
 * Copyright Google LLC All Rights Reserved.
 *
 * Use of this source code is governed by an MIT-style license that can be
 * found in the LICENSE file at https://angular.dev/license
 */

import {Signal, signal, WritableSignal} from '@angular/core';
import {
  consumerAfterComputation,
  consumerBeforeComputation,
  producerIncrementEpoch,
  producerNotifyConsumers,
  REACTIVE_NODE,
  ReactiveNode,
  SIGNAL,
} from '@angular/core/primitives/signals';
import {isArray, isObject} from './type_guards';

interface KeyNotifierNode extends ReactiveNode {
  notifier: KeyNotifier;
}

const KEY_NOTIFIER_NODE: Omit<KeyNotifierNode, 'notifier'> = {
  ...REACTIVE_NODE,
  consumerIsAlwaysLive: true,
  consumerAllowSignalWrites: false,
  consumerMarkedDirty: (node: KeyNotifierNode) => {
    node.notifier.invalidate();
    // Stay subscribed: nothing polls this node, so it must never remain dirty.
    node.dirty = false;
  },
};

const notifiers = new WeakMap<Signal<unknown>, KeyNotifier>();

/**
 * Tells the fields that read a property of an object signal when that property changed, without
 * waking the fields of the other properties.
 *
 * A field's value is a property of its parent's value. If every field read the parent's signal, any
 * write would mark every sibling dirty (and everything that reads them, such as their views) and
 * each one would then find its own value unchanged. Fields read a per-property version signal
 * instead, and this class bumps the versions that really changed.
 *
 * It subscribes to the source signal once. Its notification runs synchronously inside the write,
 * so a field read right after a write sees the new value, and no signal is written from there:
 * the version signals are marked changed in the graph directly.
 *
 * - A write that goes through a field names its property (`writeKey`), so only that property is
 *   bumped, plus whatever else the source changed on its own (see `invalidateOtherChanges`).
 * - A write that does not go through a field, `model.set(...)` for example, is not understood, so
 *   every property is bumped. This is the behavior without the notifier.
 */
export class KeyNotifier {
  /** Changes when the set of properties, or which of them are `undefined`, may have changed. */
  readonly structure: WritableSignal<number> = signal(0);

  private readonly versions = new Map<PropertyKey, WritableSignal<number>>();
  private writingKey: PropertyKey | undefined;
  private writeChangesStructure = false;
  private subscribed = false;

  constructor(private readonly source: Signal<unknown>) {}

  /** Starts listening to the source. Done lazily: the source may not be readable at construction. */
  subscribe(): void {
    if (this.subscribed) {
      return;
    }
    this.subscribed = true;

    const node: KeyNotifierNode = Object.create(KEY_NOTIFIER_NODE);
    node.notifier = this;

    const previous = consumerBeforeComputation(node);
    try {
      this.source();
    } finally {
      consumerAfterComputation(node, previous);
    }
  }

  /** The signal that changes when the property `key` may have changed. */
  versionOf(key: PropertyKey): Signal<number> {
    let version = this.versions.get(key);
    if (version === undefined) {
      this.versions.set(key, (version = signal(0)));
    }
    return version;
  }

  /**
   * Runs `write`, a write to the source that changes the property `key`.
   *
   * @param changesStructure Whether the write may add, remove, or empty a property.
   */
  writeKey(key: PropertyKey, changesStructure: boolean, write: () => void): void {
    this.writingKey = key;
    this.writeChangesStructure = changesStructure;
    try {
      write();
    } finally {
      this.writingKey = undefined;
      this.writeChangesStructure = false;
    }
  }

  /**
   * Bumps the properties that a keyed write changed besides its own, which happens when the source
   * is a writable that transforms what it is given.
   */
  invalidateOtherChanges(before: unknown, after: unknown, writtenKey: PropertyKey): void {
    if (!isObject(before) || !isObject(after)) {
      this.invalidateAll();
      return;
    }

    let structural = Object.keys(before).length !== Object.keys(after).length;
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (key === writtenKey || Object.is(before[key], after[key])) {
        continue;
      }
      structural ||= (before[key] === undefined) !== (after[key] === undefined);
      this.bumpKey(key);
    }
    if (structural) {
      this.bump(this.structure);
    }
  }

  /** Called synchronously when the source changed. */
  invalidate(): void {
    if (this.writingKey === undefined) {
      this.invalidateAll();
      return;
    }
    if (this.writeChangesStructure) {
      this.bump(this.structure);
    }
    this.bumpKey(this.writingKey);
  }

  private invalidateAll(): void {
    this.bump(this.structure);
    for (const version of this.versions.values()) {
      this.bump(version);
    }
  }

  private bumpKey(key: PropertyKey): void {
    const version = this.versions.get(key);
    if (version !== undefined) {
      this.bump(version);
    }
  }

  private bump(version: WritableSignal<number>): void {
    const node = (version as unknown as {[SIGNAL]: ReactiveNode})[SIGNAL];
    node.version++;
    producerIncrementEpoch();
    producerNotifyConsumers(node);
  }
}

/** The notifier of `source`, shared by every field that reads a property of it. */
export function keyNotifierOf(source: Signal<unknown>): KeyNotifier {
  let notifier = notifiers.get(source);
  if (notifier === undefined) {
    notifiers.set(source, (notifier = new KeyNotifier(source)));
  }
  return notifier;
}

/** Whether writing `value` to `key` of `parent` may change the structure of the children. */
export function writeChangesStructure(parent: unknown, key: PropertyKey, value: unknown): boolean {
  // The identity of an array element is tracked, so any write to an array may change it.
  return (
    isArray(parent) ||
    ((parent as Record<PropertyKey, unknown>)?.[key] === undefined) !== (value === undefined)
  );
}
