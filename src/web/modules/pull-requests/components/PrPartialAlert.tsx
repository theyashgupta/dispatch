import { Alert, AlertDescription } from "@/components/ui/alert";

export function PrPartialAlert() {
  return (
    <Alert variant="muted" role="status" className="px-4 py-2">
      <AlertDescription className="font-semibold">
        Some pull requests may be missing: a GitHub search matched more than
        1000 results or did not finish, or an organization needs SAML single
        sign-on.
      </AlertDescription>
    </Alert>
  );
}
