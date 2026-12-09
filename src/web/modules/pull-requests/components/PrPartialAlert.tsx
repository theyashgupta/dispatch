import { Alert, AlertDescription } from "@/components/ui/alert";

export function PrPartialAlert() {
  return (
    <Alert variant="muted" role="status" className="px-4 py-2">
      <AlertDescription className="font-semibold">
        Some pull requests may be missing: GitHub returned more than 100 results
        in a search, or an organization needs SAML single sign-on.
      </AlertDescription>
    </Alert>
  );
}
