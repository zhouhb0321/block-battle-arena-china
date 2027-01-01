import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent } from '@/components/ui/card';
import { AlertCircle, CheckCircle, FileText, Upload } from 'lucide-react';
import { decodeV4Replay } from '@/utils/replayV4/codec';
import { convertJstrisToV4 } from '@/utils/jstrisConverter';
import ReplayViewer from '@/replay/ReplayViewer';
import type { V4ReplayData } from '@/utils/replayV4/types';

interface ReplayImporterProps {
  isOpen?: boolean;
  onClose?: () => void;
}

/**
 * Import a pasted replay: accepts our own V4 binary (Base64), a V4 JSON
 * payload, or a Jstris replay code. Imported replays are played locally and
 * are not uploaded to the database.
 */
export const ReplayImporter: React.FC<ReplayImporterProps> = ({ isOpen: controlledOpen, onClose: controlledOnClose }) => {
  const [internalOpen, setInternalOpen] = useState(false);
  const [input, setInput] = useState('');
  const [replay, setReplay] = useState<V4ReplayData | null>(null);
  const [error, setError] = useState('');
  const [playerOpen, setPlayerOpen] = useState(false);

  const isOpen = controlledOpen !== undefined ? controlledOpen : internalOpen;
  const close = () => {
    setInternalOpen(false);
    setPlayerOpen(false);
    controlledOnClose?.();
  };

  const decodeInput = async (raw: string): Promise<V4ReplayData> => {
    const text = raw.trim();
    if (text.startsWith('{')) {
      const parsed = JSON.parse(text);
      if (parsed.version === '4.0' && Array.isArray(parsed.events)) return parsed as V4ReplayData;
      if (parsed.c && parsed.d) return convertJstrisToV4(parsed, 'import');
      throw new Error('JSON is not a V4 replay or Jstris replay');
    }
    if (text.startsWith('N4Ig')) {
      return convertJstrisToV4({ encodedData: text }, 'import');
    }
    // Our V4 binary is Base64 encoded (RPV4 magic -> 'UlBWN' prefix).
    try {
      const binary = atob(text);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const decoded = await decodeV4Replay(bytes);
      if (decoded) return decoded;
    } catch { /* fall through */ }
    throw new Error('Unrecognized replay data. Paste a V4 JSON/Base64 replay or a Jstris replay code.');
  };

  const handleImport = async () => {
    if (!input.trim()) return;
    setError('');
    try {
      setReplay(await decodeInput(input));
    } catch (err) {
      setReplay(null);
      setError(err instanceof Error ? err.message : 'Failed to parse replay');
    }
  };

  return (
    <>
      <Button variant="outline" onClick={() => setInternalOpen(true)}>
        <Upload className="w-4 h-4 mr-2" />
        读取录像
      </Button>
      {isOpen && !playerOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" onClick={close}>
          <Card className="max-w-2xl w-full p-6" onClick={(e) => e.stopPropagation()}>
            <h2 className="font-bold text-lg flex items-center gap-2 mb-3">
              <FileText className="w-5 h-5" /> 读取录像
            </h2>
            <p className="text-sm text-muted-foreground mb-2">
              粘贴 V4 录像 JSON / Base64 或 Jstris replay code；导入的录像只在本地播放，不会上传。
            </p>
            <Textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="粘贴录像数据..."
              className="min-h-[140px] font-mono text-xs"
            />
            {error && (
              <Card className="mt-3 border-red-200 bg-red-50">
                <CardContent className="p-3 flex items-center gap-2 text-red-600 text-sm">
                  <AlertCircle className="w-4 h-4" /> {error}
                </CardContent>
              </Card>
            )}
            {replay && (
              <Card className="mt-3 border-green-200 bg-green-50">
                <CardContent className="p-3 text-sm text-green-700 flex flex-wrap gap-x-4 gap-y-1">
                  <span className="flex items-center gap-1"><CheckCircle className="w-4 h-4" /> 解析成功</span>
                  <span>模式: {replay.metadata.gameMode}</span>
                  <span>方块数: {replay.stats.lockCount}</span>
                  <span>得分: {replay.stats.finalScore}</span>
                </CardContent>
              </Card>
            )}
            <div className="flex justify-end gap-2 mt-4">
              <Button variant="ghost" onClick={close}>关闭</Button>
              <Button onClick={handleImport} disabled={!input.trim()}>解析</Button>
              <Button onClick={() => setPlayerOpen(true)} disabled={!replay}>播放</Button>
            </div>
          </Card>
        </div>
      )}
      {replay && playerOpen && (
        <div className="fixed inset-0 z-50 bg-background">
          <ReplayViewer
            replay={replay}
            autoPlay
            onClose={() => setPlayerOpen(false)}
          />
        </div>
      )}
    </>
  );
};
