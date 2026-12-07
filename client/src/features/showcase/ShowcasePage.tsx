import { useTranslation } from 'react-i18next';
import { Alert } from '../../components/ui/Alert';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../components/ui/Card';

export function ShowcasePage() {
  const { t } = useTranslation();

  return (
    <div className="mx-auto max-w-4xl">
      <Card>
        <CardHeader>
          <CardTitle>{t('showcase.title')}</CardTitle>
          <CardDescription>{t('showcase.subtitle')}</CardDescription>
        </CardHeader>
        <CardContent>
          <Alert variant="info">{t('showcase.phaseNotice')}</Alert>
        </CardContent>
      </Card>
    </div>
  );
}
