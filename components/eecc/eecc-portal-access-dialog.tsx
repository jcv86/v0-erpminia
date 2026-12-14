'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { formatRutDisplay } from '@/lib/carpeta-arranque';
import type { EeccRow } from './eecc-form-dialog';

interface Settings {
  period: string;
  canManageAccount: boolean;
  folders: { id: string; empresa_nombre: string }[];
  account: { folder_id: string; enabled: boolean; revision: string; requires_password: boolean } | null;
}

async function readSettings(url: string): Promise<Settings> {
  const response = await fetch(url, { cache: 'no-store' });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'No se pudo consultar el acceso');
  return data;
}

export function EeccPortalAccessDialog({ company, onClose }: { company: EeccRow; onClose: () => void }) {
  const url = `/api/eecc/${company.id}/portal-access`;
  const { data, error, mutate } = useSWR(url, readSettings, { revalidateOnFocus: false });
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const canManageAccount = data?.canManageAccount ?? false;
  const folderId = canManageAccount
    ? selectedFolder ?? data?.folders.find((folder) => folder.id === data.account?.folder_id)?.id ?? data?.folders[0]?.id ?? ''
    : data?.account?.folder_id ?? '';

  async function save(enabled: boolean) {
    if (!data) return;
    setSaving(true);
    try {
      const response = await fetch(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled, folderId, revision: data.account?.revision ?? null,
          ...(enabled && password ? { password } : {}),
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'No se pudo guardar el acceso');
      toast.success(canManageAccount
        ? enabled ? 'Acceso al portal guardado' : 'Acceso al portal revocado'
        : 'Clave de IAS actualizada');
      onClose();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : 'No se pudo guardar el acceso');
    } finally {
      setSaving(false);
    }
  }

  async function prepareFolder() {
    setSaving(true);
    try {
      const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' } });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'No se pudo preparar la carpeta');
      await mutate();
      setSelectedFolder(result.folderId);
      toast.success('Carpeta del período disponible');
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : 'No se pudo preparar la carpeta');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Acceso al portal de proveedores</DialogTitle>
          <DialogDescription>{company.name} · {formatRutDisplay(company.rut)}</DialogDescription>
        </DialogHeader>
        {error && <p role="alert" className="text-sm text-destructive">{error.message}</p>}
        {!data && !error && <p role="status" className="text-sm">Cargando configuración…</p>}
        {data && (
          <form onSubmit={(event) => { event.preventDefault(); void save(true); }} className="space-y-4">
            <p className="text-sm">{data.account?.enabled ? 'Acceso habilitado' : 'Acceso sin habilitar'}</p>
            {canManageAccount && (data.folders.length > 0 ? (
              <div className="grid gap-2">
                <Label htmlFor="portal-folder">Carpeta del período {data.period.slice(0, 7)}</Label>
                <select id="portal-folder" className="rounded-md border bg-background p-2 text-sm" value={folderId} onChange={(event) => setSelectedFolder(event.target.value)}>
                  {data.folders.map((folder) => <option key={folder.id} value={folder.id}>{folder.empresa_nombre}</option>)}
                </select>
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-sm">La empresa aún no tiene carpeta para este período.</p>
                <Button type="button" variant="outline" disabled={saving} onClick={() => void prepareFolder()}>Crear carpeta del período</Button>
              </div>
            ))}
            <div className="grid gap-2">
              <Label htmlFor="portal-new-password">{!canManageAccount ? 'Nueva clave' : data.account && !data.account.requires_password ? 'Nueva clave (opcional)' : 'Clave de acceso'}</Label>
              <Input
                id="portal-new-password" type="password" autoComplete="new-password"
                minLength={16} maxLength={512} required={!canManageAccount || !data.account || data.account.requires_password}
                value={password} onChange={(event) => setPassword(event.target.value)}
                aria-describedby="portal-password-help"
              />
              <p id="portal-password-help" className="text-sm text-muted-foreground">
                Puedes usar una frase de al menos 16 caracteres. Al cambiarla, se cierran las sesiones del contratista.
              </p>
            </div>
            <DialogFooter>
              {canManageAccount && data.account?.enabled && <Button type="button" variant="outline" disabled={saving} onClick={() => void save(false)}>Revocar acceso</Button>}
              <Button type="submit" disabled={saving || !folderId || (!canManageAccount && !password.trim())}>
                {canManageAccount ? 'Guardar acceso' : 'Cambiar clave'}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
