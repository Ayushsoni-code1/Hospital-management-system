import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { Alert } from '../../components/ui/Alert';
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
import { ApiError } from '../../lib/api';
import { getDefaultRouteForRoles, useAuth } from './authContextStore';

const loginSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});

type LoginFormValues = z.infer<typeof loginSchema>;

export function LoginPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user, publicSettings, login } = useAuth();
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      email: '',
      password: '',
    },
  });

  if (user) {
    return <Navigate to={getDefaultRouteForRoles(user.roles)} replace />;
  }

  const onSubmit = async (values: LoginFormValues) => {
    setServerError(null);
    try {
      const signedIn = await login(values);
      navigate(getDefaultRouteForRoles(signedIn.roles), { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        setServerError(err.message);
      } else {
        setServerError('Unable to sign in. Please try again.');
      }
    }
  };

  const clinicName = publicSettings?.name ?? t('app.defaultClinicName');

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 py-8">
      {import.meta.env.DEV && (
        <div className="mb-4 w-full max-w-md rounded-md border border-amber-300 bg-amber-50 px-4 py-2 text-center text-xs font-medium text-amber-950">
          {t('app.demoBanner')}
        </div>
      )}

      <Card className="w-full max-w-md">
        <CardHeader>
          <div className="flex items-center gap-3">
            {publicSettings?.logoUrl ? (
              <img
                src={publicSettings.logoUrl}
                alt={clinicName}
                className="h-10 w-10 rounded-md object-contain"
              />
            ) : (
              <div
                aria-hidden="true"
                className="flex h-10 w-10 items-center justify-center rounded-md bg-teal-700 text-sm font-bold text-white"
              >
                {clinicName.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div>
              <CardTitle>{clinicName}</CardTitle>
              <CardDescription>{t('login.subtitle')}</CardDescription>
            </div>
          </div>
        </CardHeader>

        <CardContent>
          <h1 className="mb-4 text-base font-semibold text-slate-900">{t('login.title')}</h1>

          {serverError && (
            <Alert variant="error" role="alert" className="mb-4">
              {serverError}
            </Alert>
          )}

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <div className="space-y-1.5">
              <Label htmlFor="login-email">{t('login.emailLabel')}</Label>
              <Input
                id="login-email"
                type="email"
                autoComplete="email"
                placeholder={t('login.emailPlaceholder')}
                aria-invalid={Boolean(errors.email)}
                {...register('email')}
              />
              {errors.email && (
                <p className="text-xs text-red-700" role="alert">
                  {errors.email.message ?? t('login.emailRequired')}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="login-password">{t('login.passwordLabel')}</Label>
              <Input
                id="login-password"
                type="password"
                autoComplete="current-password"
                placeholder={t('login.passwordPlaceholder')}
                aria-invalid={Boolean(errors.password)}
                {...register('password')}
              />
              {errors.password && (
                <p className="text-xs text-red-700" role="alert">
                  {errors.password.message ?? t('login.passwordRequired')}
                </p>
              )}
            </div>

            <Button type="submit" size="lg" className="w-full" disabled={isSubmitting}>
              {isSubmitting ? t('login.submitting') : t('login.submit')}
            </Button>
          </form>

          <p className="mt-4 text-center text-xs text-slate-500">{t('login.noPublicSignup')}</p>
        </CardContent>
      </Card>
    </div>
  );
}
