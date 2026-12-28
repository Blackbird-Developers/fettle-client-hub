/**
 * How long Fettle keeps the records that outlive a MyFettle account. Shown on
 * /privacy and /delete-account, which the App Store and Google Play link to, so
 * the two pages always say the same thing.
 *
 * - Session and counselling records: IACP Record Keeping and Retention
 *   Guidelines V2.1 (7 years; young people until 25, or 26 if 17 at the end).
 * - Payments: Revenue's 6 years for business records.
 * - Emails and care team contact: Fettle's own choice, no rule sets it.
 *
 * Nothing deletes these records automatically. The first ones reach their limit
 * in March 2027 (payments) and April 2027 (sessions).
 */
export function RetentionPeriods() {
  return (
    <ul className="list-disc list-inside space-y-1">
      <li>
        <strong>Records of your sessions, and the counselling records your therapist keeps:</strong> 7 years after your
        last session. For someone under 18, until they turn 25, or 26 if they were 17 when their sessions ended.
      </li>
      <li>
        <strong>Payments, receipts, invoices and bundles you have bought:</strong> 6 years after the payment, as tax law
        requires.
      </li>
      <li>
        <strong>Emails we have sent you, and messages and notes from your contact with our care team:</strong> 2 years
        after you were last in touch with us.
      </li>
    </ul>
  );
}
