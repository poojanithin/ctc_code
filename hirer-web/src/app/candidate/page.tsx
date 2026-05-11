import Link from 'next/link';
import styles from './candidate.module.css';

export default function CandidateEntryPage() {
  return (
    <main className={styles.entry}>
      <section className={styles.entryShell}>
        <div className={styles.entryBrand}>
          Cut<span>The</span>Crapp
        </div>

        <div className={styles.entryCard}>
          <p className={styles.entryEyebrow}>Candidate assessment</p>
          <h1 className={styles.entryTitle}>
            Open your private role link
          </h1>
          <p className={styles.entryCopy}>
            Candidate assessments are tied to a specific role. Use the link shared by CutTheCrapp or the hiring team.
          </p>

          <div className={styles.entryNotice}>
            Link format: <span className="font-medium">/candidate/apply/role-id</span>
          </div>

          <Link
            href="/"
            className={styles.entryButton}
          >
            Back to CutTheCrap
          </Link>
        </div>
      </section>
    </main>
  );
}
