import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { z } from 'zod';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../components/ui/Card';
import { Input } from '../../components/ui/Input';
import { Label } from '../../components/ui/Label';
import { ModalDialog } from '../../components/ui/ModalDialog';
import { apiFetch } from '../../lib/api';
import { formatDateTimeIST } from '../../lib/format';
import type { AuthUser, Role } from '../../types/auth';
import { useAuth } from '../auth/authContextStore';

const ROLE_OPTIONS: Role[] = ['receptionist', 'doctor', 'admin'];

const createUserSchema = z.object({
  name: z.string().trim().min(2, 'Full name is required').max(120),
  email: z.string().trim().email('Valid email is required'),
  mobile: z
    .string()
    .trim()
    .regex(/^\+91\d{10}$/, 'Use +91 followed by 10 digits'),
  password: z.string().min(8, 'Password must be at least 8 characters').max(200),
  roles: z.array(z.enum(['receptionist', 'doctor', 'admin'])).min(1, 'Select at least one role'),
  speciality: z.string().trim().max(120).optional(),
  registrationNo: z.string().trim().max(80).optional(),
});

type CreateUserValues = z.infer<typeof createUserSchema>;

interface EditUserState {
  id: string;
  name: string;
  mobile: string;
  roles: Role[];
  speciality: string;
  registrationNo: string;
}

export function UsersPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { user: currentUser } = useAuth();

  const [editingUser, setEditingUser] = useState<EditUserState | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [deactivateTarget, setDeactivateTarget] = useState<AuthUser | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AuthUser | null>(null);

  const usersQuery = useQuery({
    queryKey: ['admin', 'users'],
    queryFn: async () => {
      const res = await apiFetch<{ users: AuthUser[] }>('/api/users');
      return res.users;
    },
  });

  const {
    register,
    handleSubmit,
    control,
    setValue,
    reset,
    formState: { errors },
  } = useForm<CreateUserValues>({
    resolver: zodResolver(createUserSchema),
    defaultValues: {
      name: '',
      email: '',
      mobile: '+91',
      password: '',
      roles: ['receptionist'],
      speciality: '',
      registrationNo: '',
    },
  });

  const selectedRoles = useWatch({ control, name: 'roles' }) ?? [];
  const includesDoctor = selectedRoles.includes('doctor');

  const toggleRole = (role: Role) => {
    const exists = selectedRoles.includes(role);
    const next = exists ? selectedRoles.filter((r) => r !== role) : [...selectedRoles, role];
    setValue('roles', next, { shouldValidate: true });
  };

  const createMutation = useMutation({
    mutationFn: (values: CreateUserValues) =>
      apiFetch<{ user: AuthUser }>('/api/users', {
        method: 'POST',
        body: JSON.stringify({
          name: values.name,
          email: values.email,
          mobile: values.mobile,
          password: values.password,
          roles: values.roles,
          ...(values.roles.includes('doctor')
            ? {
                doctorProfile: {
                  speciality: values.speciality ?? '',
                  registrationNo: values.registrationNo ?? '',
                  allowSignatureOnBills: false,
                },
              }
            : {}),
        }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin', 'users'] });
      void qc.invalidateQueries({ queryKey: ['users', 'doctors'] });
      reset();
      toast.success(t('admin.userCreated'));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const updateUserMutation = useMutation({
    mutationFn: (input: {
      id: string;
      name?: string;
      mobile?: string;
      roles?: Role[];
      doctorProfile?: { speciality: string; registrationNo: string };
      isActive?: boolean;
      unlock?: boolean;
    }) =>
      apiFetch<{ user: AuthUser }>(`/api/users/${input.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.mobile !== undefined ? { mobile: input.mobile } : {}),
          ...(input.roles !== undefined ? { roles: input.roles } : {}),
          ...(input.doctorProfile !== undefined ? { doctorProfile: input.doctorProfile } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          ...(input.unlock ? { unlock: true } : {}),
        }),
      }),
    onSuccess: () => {
      setEditingUser(null);
      setEditError(null);
      void qc.invalidateQueries({ queryKey: ['admin', 'users'] });
      void qc.invalidateQueries({ queryKey: ['users', 'doctors'] });
      toast.success(t('admin.userUpdated'));
    },
    onError: (err: Error) => {
      setEditError(err.message);
      toast.error(err.message);
    },
  });

  const deleteUserMutation = useMutation({
    mutationFn: (id: string) => apiFetch<{ ok: boolean }>(`/api/users/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setDeleteTarget(null);
      void qc.invalidateQueries({ queryKey: ['admin', 'users'] });
      void qc.invalidateQueries({ queryKey: ['users', 'doctors'] });
      toast.success('Staff account soft-deleted.');
    },
    onError: (err: Error) => toast.error(err.message),
  });

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>{t('admin.createUser')}</CardTitle>
          <CardDescription>{t('admin.usersSubtitle')}</CardDescription>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={handleSubmit((values) => createMutation.mutate(values))}
            className="grid gap-4 sm:grid-cols-2"
            noValidate
          >
            <div className="space-y-1.5">
              <Label htmlFor="user-name">{t('admin.fullName')}</Label>
              <Input id="user-name" {...register('name')} />
              {errors.name && <p className="text-xs text-red-700">{errors.name.message}</p>}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="user-email">{t('admin.email')}</Label>
              <Input id="user-email" type="email" {...register('email')} />
              {errors.email && <p className="text-xs text-red-700">{errors.email.message}</p>}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="user-mobile">{t('admin.mobile')}</Label>
              <Input id="user-mobile" {...register('mobile')} />
              {errors.mobile && <p className="text-xs text-red-700">{errors.mobile.message}</p>}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="user-password">{t('admin.password')}</Label>
              <Input id="user-password" type="password" {...register('password')} />
              {errors.password && <p className="text-xs text-red-700">{errors.password.message}</p>}
            </div>

            <div className="space-y-2 sm:col-span-2">
              <Label>{t('admin.rolesLabel')}</Label>
              <div className="flex flex-wrap gap-4">
                {ROLE_OPTIONS.map((role) => (
                  <label key={role} className="flex items-center gap-2 text-sm text-slate-800">
                    <input
                      type="checkbox"
                      checked={selectedRoles.includes(role)}
                      onChange={() => toggleRole(role)}
                      className="h-4 w-4 rounded border-slate-300 text-teal-700"
                    />
                    <span>{t(`roles.${role}`)}</span>
                  </label>
                ))}
              </div>
              {errors.roles && <p className="text-xs text-red-700">{errors.roles.message}</p>}
            </div>

            {includesDoctor && (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="user-speciality">{t('admin.speciality')}</Label>
                  <Input id="user-speciality" {...register('speciality')} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="user-regno">{t('admin.doctorRegNo')}</Label>
                  <Input id="user-regno" {...register('registrationNo')} />
                </div>
              </>
            )}

            <div className="flex justify-end sm:col-span-2">
              <Button type="submit" disabled={createMutation.isPending}>
                {t('admin.createSubmit')}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('admin.usersTitle')}</CardTitle>
        </CardHeader>
        <CardContent>
          {usersQuery.isError && (
            <Alert variant="error" role="alert">
              {usersQuery.error.message}
            </Alert>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 text-xs uppercase text-slate-600">
                <tr>
                  <th className="py-2 pr-4">{t('admin.fullName')}</th>
                  <th className="py-2 pr-4">{t('admin.email')}</th>
                  <th className="py-2 pr-4">{t('admin.rolesLabel')}</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 pr-4">Last Login</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(usersQuery.data ?? []).map((u) => (
                  <tr key={u.id}>
                    <td className="py-3 pr-4 font-medium text-slate-900">{u.name}</td>
                    <td className="py-3 pr-4 text-slate-600">{u.email}</td>
                    <td className="py-3 pr-4">
                      <div className="flex flex-wrap gap-1">
                        {u.roles.map((r) => (
                          <Badge key={r} variant="teal">
                            {t(`roles.${r}`)}
                          </Badge>
                        ))}
                      </div>
                    </td>
                    <td className="py-3 pr-4">
                      <Badge variant={u.isActive ? 'green' : 'red'}>
                        {u.isActive ? t('admin.statusActive') : t('admin.statusInactive')}
                      </Badge>
                    </td>
                    <td className="py-3 pr-4 text-slate-600">
                      {u.lastLoginAt ? formatDateTimeIST(u.lastLoginAt) : '—'}
                    </td>
                    <td className="py-3 text-right">
                      <div className="flex justify-end gap-1.5">
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Edit ${u.name}`}
                          onClick={() => {
                            setEditError(null);
                            setEditingUser({
                              id: u.id,
                              name: u.name,
                              mobile: u.mobile,
                              roles: u.roles,
                              speciality: u.doctorProfile?.speciality ?? '',
                              registrationNo: u.doctorProfile?.registrationNo ?? '',
                            });
                          }}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => updateUserMutation.mutate({ id: u.id, unlock: true })}
                        >
                          {t('admin.unlock')}
                        </Button>
                        {u.id !== currentUser?.id && (
                          <>
                            <Button
                              size="sm"
                              variant={u.isActive ? 'destructive' : 'secondary'}
                              onClick={() => {
                                if (u.isActive) {
                                  setDeactivateTarget(u);
                                } else {
                                  updateUserMutation.mutate({ id: u.id, isActive: true });
                                }
                              }}
                            >
                              {u.isActive ? t('admin.deactivate') : t('admin.activate')}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              aria-label={`Delete ${u.name}`}
                              className="text-red-700"
                              onClick={() => setDeleteTarget(u)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Edit User Modal */}
      {editingUser && (
        <ModalDialog
          onClose={() => setEditingUser(null)}
          labelledBy="edit-user-title"
          panelClassName="space-y-4"
        >
          <h3 id="edit-user-title" className="text-base font-semibold text-slate-900">
            Edit Staff Account
          </h3>
          {editError && (
            <Alert variant="error" role="alert">
              {editError}
            </Alert>
          )}
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="edit-u-name">{t('admin.fullName')}</Label>
              <Input
                id="edit-u-name"
                value={editingUser.name}
                onChange={(e) =>
                  setEditingUser((prev) => (prev ? { ...prev, name: e.target.value } : null))
                }
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="edit-u-mobile">{t('admin.mobile')}</Label>
              <Input
                id="edit-u-mobile"
                value={editingUser.mobile}
                onChange={(e) =>
                  setEditingUser((prev) => (prev ? { ...prev, mobile: e.target.value } : null))
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label>{t('admin.rolesLabel')}</Label>
              <div className="flex flex-wrap gap-3">
                {ROLE_OPTIONS.map((role) => (
                  <label key={role} className="flex items-center gap-2 text-sm text-slate-800">
                    <input
                      type="checkbox"
                      checked={editingUser.roles.includes(role)}
                      onChange={() =>
                        setEditingUser((prev) => {
                          if (!prev) return null;
                          const next = prev.roles.includes(role)
                            ? prev.roles.filter((r) => r !== role)
                            : [...prev.roles, role];
                          return { ...prev, roles: next };
                        })
                      }
                      className="h-4 w-4 rounded border-slate-300 text-teal-700"
                    />
                    <span>{t(`roles.${role}`)}</span>
                  </label>
                ))}
              </div>
            </div>
            {editingUser.roles.includes('doctor') && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="edit-u-spec">{t('admin.speciality')}</Label>
                  <Input
                    id="edit-u-spec"
                    value={editingUser.speciality}
                    onChange={(e) =>
                      setEditingUser((prev) =>
                        prev ? { ...prev, speciality: e.target.value } : null,
                      )
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="edit-u-reg">{t('admin.doctorRegNo')}</Label>
                  <Input
                    id="edit-u-reg"
                    value={editingUser.registrationNo}
                    onChange={(e) =>
                      setEditingUser((prev) =>
                        prev ? { ...prev, registrationNo: e.target.value } : null,
                      )
                    }
                  />
                </div>
              </div>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setEditingUser(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={
                editingUser.roles.length === 0 ||
                editingUser.name.trim().length < 2 ||
                updateUserMutation.isPending
              }
              onClick={() =>
                updateUserMutation.mutate({
                  id: editingUser.id,
                  name: editingUser.name.trim(),
                  mobile: editingUser.mobile.trim(),
                  roles: editingUser.roles,
                  ...(editingUser.roles.includes('doctor')
                    ? {
                        doctorProfile: {
                          speciality: editingUser.speciality.trim(),
                          registrationNo: editingUser.registrationNo.trim(),
                        },
                      }
                    : {}),
                })
              }
            >
              Save Changes
            </Button>
          </div>
        </ModalDialog>
      )}

      {/* Deactivate User Confirmation Modal */}
      {deactivateTarget && (
        <ModalDialog
          onClose={() => setDeactivateTarget(null)}
          labelledBy="deactivate-user-title"
          panelClassName="space-y-4"
        >
          <h3 id="deactivate-user-title" className="text-base font-semibold text-slate-900">
            Deactivate staff account?
          </h3>
          <p className="text-sm text-slate-600">
            {deactivateTarget.name} ({deactivateTarget.email}) will immediately lose access to the
            clinic workspace until reactivated.
          </p>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setDeactivateTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={updateUserMutation.isPending}
              onClick={() => {
                updateUserMutation.mutate({ id: deactivateTarget.id, isActive: false });
                setDeactivateTarget(null);
              }}
            >
              Confirm Deactivate
            </Button>
          </div>
        </ModalDialog>
      )}

      {/* Soft Delete User Modal */}
      {deleteTarget && (
        <ModalDialog
          onClose={() => setDeleteTarget(null)}
          labelledBy="delete-user-title"
          panelClassName="space-y-4"
        >
          <h3 id="delete-user-title" className="text-base font-semibold text-slate-900">
            Soft-delete staff account?
          </h3>
          <p className="text-sm text-slate-600">
            {deleteTarget.name} ({deleteTarget.email}) will be deactivated and soft-deleted. Audit
            history is preserved.
          </p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={deleteUserMutation.isPending}
              onClick={() => deleteUserMutation.mutate(deleteTarget.id)}
            >
              Confirm Delete
            </Button>
          </div>
        </ModalDialog>
      )}
    </div>
  );
}
