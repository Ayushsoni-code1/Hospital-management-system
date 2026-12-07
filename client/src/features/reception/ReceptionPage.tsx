import { useTranslation } from 'react-i18next';
import { Alert } from '../../components/ui/Alert';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../components/ui/Card';

export function ReceptionPage() {
  const { t } = useTranslation();

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>{t('reception.title')}</CardTitle>
          <CardDescription>{t('reception.subtitle')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Alert variant="info">{t('reception.phaseNotice')}</Alert>
          <p className="text-xs text-slate-600">{t('reception.privacyNotice')}</p>
        </CardContent>
      </Card>
    </div>
  );
}
