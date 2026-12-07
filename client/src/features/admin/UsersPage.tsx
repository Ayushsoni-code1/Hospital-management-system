import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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

export function UsersPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { user: currentUser } = useAuth();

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
      reset();
      toast.success(t('admin.userCreated'));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const updateUserMutation = useMutation({
    mutationFn: (input: { id: string; isActive?: boolean; unlock?: boolean }) =>
      apiFetch<{ user: AuthUser }>(`/api/users/${input.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          ...(input.unlock ? { unlock: true } : {}),
        }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin', 'users'] });
      toast.success(t('admin.userUpdated'));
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
              <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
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
                      <div className="flex justify-end gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => updateUserMutation.mutate({ id: u.id, unlock: true })}
                        >
                          {t('admin.unlock')}
                        </Button>
                        {u.id !== currentUser?.id && (
                          <Button
                            size="sm"
                            variant={u.isActive ? 'destructive' : 'secondary'}
                            onClick={() =>
                              updateUserMutation.mutate({ id: u.id, isActive: !u.isActive })
                            }
                          >
                            {u.isActive ? t('admin.deactivate') : t('admin.activate')}
                          </Button>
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
    </div>
  );
}
