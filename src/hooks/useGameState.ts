import { useState, useCallback } from 'react';
import type { Board, GamePiece } from '@/utils/gameTypes';

export interface GameStateSnapshot {
  board: Board;
  currentPiece: GamePiece | null;
  nextPieces: GamePiece[];
  holdPiece: GamePiece | null;
  canHold: boolean;
  score: number;
  lines: number;
  level: number;
  comboCount: number;
  isB2B: number;
}

interface UseGameStateProps {
  maxHistorySize?: number;
  enabled?: boolean;
}

const cloneSnapshot = (snapshot: GameStateSnapshot): GameStateSnapshot => ({
  ...snapshot,
  board: snapshot.board.map(row => [...row]),
  currentPiece: snapshot.currentPiece ? { ...snapshot.currentPiece } : null,
  nextPieces: snapshot.nextPieces.map(p => ({ ...p })),
  holdPiece: snapshot.holdPiece ? { ...snapshot.holdPiece } : null,
});

export const useGameState = ({ maxHistorySize = 100, enabled = true }: UseGameStateProps = {}) => {
  // Undo/redo stacks of full snapshots. `push` is called before a piece locks;
  // undo moves the current snapshot onto the redo stack and returns the
  // previous one, redo does the mirror operation.
  const [undoStack, setUndoStack] = useState<GameStateSnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<GameStateSnapshot[]>([]);

  const push = useCallback((snapshot: GameStateSnapshot) => {
    if (!enabled) return;
    setUndoStack(prev => {
      const next = [...prev, cloneSnapshot(snapshot)];
      if (next.length > maxHistorySize) next.shift();
      return next;
    });
    setRedoStack([]);
  }, [enabled, maxHistorySize]);

  const undo = useCallback((current: GameStateSnapshot): GameStateSnapshot | null => {
    if (!enabled) return null;
    let result: GameStateSnapshot | null = null;
    setUndoStack(prev => {
      if (prev.length === 0) return prev;
      const next = [...prev];
      result = next.pop() || null;
      return next;
    });
    if (result) {
      setRedoStack(prev => [...prev, cloneSnapshot(current)]);
      return cloneSnapshot(result);
    }
    return null;
  }, [enabled]);

  const redo = useCallback((current: GameStateSnapshot): GameStateSnapshot | null => {
    if (!enabled) return null;
    let result: GameStateSnapshot | null = null;
    setRedoStack(prev => {
      if (prev.length === 0) return prev;
      const next = [...prev];
      result = next.pop() || null;
      return next;
    });
    if (result) {
      setUndoStack(prev => [...prev, cloneSnapshot(current)]);
      return cloneSnapshot(result);
    }
    return null;
  }, [enabled]);

  const clearHistory = useCallback(() => {
    setUndoStack([]);
    setRedoStack([]);
  }, []);

  return {
    push,
    undo,
    redo,
    clearHistory,
    canUndo: enabled && undoStack.length > 0,
    canRedo: enabled && redoStack.length > 0,
    historySize: undoStack.length,
  };
};