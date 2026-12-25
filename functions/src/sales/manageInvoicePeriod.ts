import { createHash } from 'node:crypto';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';

export const manageInvoicePeriod = onCall(
  {
    cors: callableCors,
    region: 'asia-south1',
    serviceAccount: 'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com',
  },
  async (req) => {
    const uid = req.auth?.uid,
      d = req.data;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in as owner.');
    if (
      !d ||
      typeof d.period !== 'string' ||
      !/^20\d\d-(0[1-9]|1[0-2])$/.test(d.period) ||
      !['review', 'open', 'close'].includes(d.action)
    )
      throw new HttpsError('invalid-argument', 'Choose a valid month and action.');
    const db = getFirestore(),
      ref = db.doc('invoiceCorrectionPeriods/' + d.period);
    return db.runTransaction(async (tx) => {
      const user = (await tx.get(db.doc('users/' + uid))).data();
      if (user?.status !== 'active' || user.role !== 'owner')
        throw new HttpsError('permission-denied', 'Active owner required.');
      const snap = await tx.get(ref),
        before = snap.data() ?? null;
      const version = snap.exists ? snap.updateTime!.seconds + '-' + snap.updateTime!.nanoseconds : 'absent';
      const current = new Date(Date.now() + 19800000).toISOString().slice(0, 7);
      if (d.action === 'review')
        return {
          version,
          current,
          period: d.period,
          open:
            before?.period === d.period &&
            before?.status === 'open' &&
            before?.accountingOpen === true &&
            before?.taxOpen === true,
          stock: before?.returnsReconciled === true,
          cod: before?.codReceivableVerified === true,
        };
      const open = d.action === 'open';
      if (
        typeof d.reason !== 'string' ||
        d.reason.trim().length < 12 ||
        d.reason.length > 500 ||
        typeof d.version !== 'string' ||
        d.version.length > 60 ||
        typeof d.stock !== 'boolean' ||
        typeof d.cod !== 'boolean'
      )
        throw new HttpsError('invalid-argument', 'Review first and give a specific reason.');
      const key = createHash('sha256')
        .update(JSON.stringify([uid, d.period, d.version, d.action, d.stock, d.cod, d.reason]))
        .digest('hex');
      const audit = db.doc('invoiceCorrectionPeriodHistory/' + key);
      if ((await tx.get(audit)).exists) return { auditId: key, replayed: true };
      if (version !== d.version) throw new HttpsError('aborted', 'Another change was saved. Review again.');
      if (
        open &&
        (d.period > current ||
          d.accountingOpen !== true ||
          d.taxOpen !== true ||
          (current !== d.period && d.historical !== true))
      )
        throw new HttpsError(
          'failed-precondition',
          'Verify open accounting and GST periods and explicitly confirm any earlier month.',
        );
      if (
        open &&
        before &&
        Object.keys(before).some(
          (k) =>
            ![
              'period',
              'status',
              'accountingOpen',
              'taxOpen',
              'returnsReconciled',
              'codReceivableVerified',
              'updatedAt',
              'updatedBy',
              'auditId',
            ].includes(k),
        )
      )
        throw new HttpsError('failed-precondition', 'Unrecognized controls. Review with finance.');
      const after = {
        period: d.period,
        status: open ? 'open' : 'closed',
        accountingOpen: open,
        taxOpen: open,
        returnsReconciled: open && d.stock,
        codReceivableVerified: open && d.cod,
        updatedAt: FieldValue.serverTimestamp(),
        updatedBy: uid,
        auditId: key,
      };
      tx.set(ref, after, { merge: true });
      tx.create(audit, {
        before,
        after,
        reason: d.reason.trim(),
        historical: d.period < current,
        actor: uid,
        createdAt: FieldValue.serverTimestamp(),
      });
      return { auditId: key, replayed: false };
    });
  },
);
