import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Button,
  EmptyState,
  Heading,
  Inline,
  Lozenge,
  ProgressBar,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  useProductContext
} from '@forge/react';
import { invoke } from '@forge/bridge';

function verdictAppearance(verdict) {
  if (verdict === 'Ready') return 'success';
  if (verdict === 'Caution') return 'inprogress';
  return 'removed';
}

function checkAppearance(status) {
  if (status === 'pass') return 'success';
  if (status === 'warn') return 'inprogress';
  return 'removed';
}

function List({ title, items }) {
  if (!items || items.length === 0) return null;
  return (
    <Stack space="space.050">
      <Heading as="h4">{title}</Heading>
      {items.map((item, index) => (
        <Text key={`${title}-${index}`}>• {item}</Text>
      ))}
    </Stack>
  );
}

function Loading({ label }) {
  return (
    <Inline space="space.100" alignBlock="center">
      <Spinner size="small" label={label} />
      <Text>{label}</Text>
    </Inline>
  );
}

function ErrorState({ title, message, onRetry }) {
  return (
    <Stack space="space.100">
      <SectionMessage appearance="error" title={title}>
        <Text>{message}</Text>
      </SectionMessage>
      <Button onClick={onRetry}>Try again</Button>
    </Stack>
  );
}

function useInvoke(name) {
  const [state, setState] = useState({ loading: true, data: null });
  const load = useCallback(() => {
    setState({ loading: true, data: null });
    invoke(name)
      .then((data) => setState({ loading: false, data }))
      .catch((error) => setState({
        loading: false,
        data: { error: error?.message || 'ShipGate could not reach its backend.' }
      }));
  }, [name]);
  useEffect(load, [load]);
  return { ...state, reload: load };
}

function IssuePanel() {
  const { loading, data, reload } = useInvoke('getReadiness');
  const [posting, setPosting] = useState(false);
  const [posted, setPosted] = useState(null);

  if (loading) return <Loading label="ShipGate is checking this issue" />;
  if (!data || data.error) {
    return (
      <ErrorState
        title="ShipGate could not check this issue"
        message={data?.error || 'No result came back. Try again.'}
        onRetry={reload}
      />
    );
  }

  const { report } = data;
  return (
    <Stack space="space.200">
      <Inline space="space.100" alignBlock="center">
        <Heading as="h2">Readiness {report.score} of 100</Heading>
        <Lozenge appearance={verdictAppearance(report.verdict)}>{report.verdict}</Lozenge>
        <Lozenge appearance="default">Confidence {report.confidence}</Lozenge>
      </Inline>
      <ProgressBar value={report.score / 100} ariaLabel={`Readiness score ${report.score} of 100`} />
      <Text>
        Deterministic readiness score for {report.key}. Every point below cites the
        field or comment it came from. {report.confidenceReason}
      </Text>
      {report.warnings?.length ? (
        <SectionMessage appearance="warning" title="Some evidence could not be read">
          {report.warnings.map((warning, index) => (
            <Text key={index}>{warning}</Text>
          ))}
        </SectionMessage>
      ) : null}
      <Stack space="space.100">
        <Heading as="h3">Score breakdown</Heading>
        {report.checks.map((check) => (
          <Stack key={check.id} space="space.025">
            <Inline space="space.100" alignBlock="center">
              <Text>
                {check.label}
              </Text>
              <Lozenge appearance={checkAppearance(check.status)}>
                {check.status} {check.points}/{check.maxPoints}
              </Lozenge>
            </Inline>
            <Text>{check.detail}</Text>
            <Text>Evidence: {check.evidence}</Text>
          </Stack>
        ))}
      </Stack>
      <List title="Gates applied" items={report.gates} />
      <List title="Blockers" items={report.blockers} />
      <List title="Missing" items={report.missing} />
      <List title="Risks" items={report.risks} />
      <List title="Next actions" items={report.nextActions} />
      <Inline space="space.100">
        <Button
          appearance="primary"
          isDisabled={posting}
          onClick={async () => {
            setPosting(true);
            setPosted(null);
            try {
              const result = await invoke('postReadinessComment');
              setPosted(result.error
                ? { appearance: 'error', text: result.error }
                : {
                    appearance: 'success',
                    text: result.alreadyPosted
                      ? `This exact report is already on ${result.issueKey}. No duplicate comment posted.`
                      : `Posted ShipGate report as a comment on ${result.issueKey}.`
                  });
            } catch (error) {
              setPosted({ appearance: 'error', text: error?.message || 'Posting failed.' });
            } finally {
              setPosting(false);
            }
          }}
        >
          {posting ? 'Posting' : 'Post report as comment'}
        </Button>
        <Button isDisabled={posting} onClick={reload}>Recheck</Button>
      </Inline>
      {posted ? (
        <SectionMessage appearance={posted.appearance} title="Comment status">
          <Text>{posted.text}</Text>
        </SectionMessage>
      ) : null}
    </Stack>
  );
}

function ProjectDashboard() {
  const { loading, data, reload } = useInvoke('getDashboard');

  if (loading) return <Loading label="ShipGate is scoring this project" />;
  if (!data || data.error) {
    return (
      <ErrorState
        title="ShipGate could not load the dashboard"
        message={data?.error || 'No result came back. Try again.'}
        onRetry={reload}
      />
    );
  }
  if (!data.rows?.length) {
    return (
      <Stack space="space.100">
        <Heading as="h2">ShipGate project readiness</Heading>
        <EmptyState
          header="No open issues"
          description="This project has no open issues to score. Create or reopen work, then recheck."
        />
        <Button onClick={reload}>Recheck</Button>
      </Stack>
    );
  }

  return (
    <Stack space="space.200">
      <Heading as="h2">ShipGate project readiness</Heading>
      <Inline space="space.100" alignBlock="center">
        <Lozenge appearance="success">Ready {data.counts.Ready}</Lozenge>
        <Lozenge appearance="inprogress">Caution {data.counts.Caution}</Lozenge>
        <Lozenge appearance="removed">Not ready {data.counts['Not ready']}</Lozenge>
        <Lozenge appearance="default">Blocked {data.blocked}</Lozenge>
        <Lozenge appearance="default">Unassigned {data.unassigned}</Lozenge>
        <Lozenge appearance="default">Overdue {data.overdue}</Lozenge>
      </Inline>
      <Text>
        {data.total} open issues scored. Average {data.average} of 100, median {data.median},
        lowest {data.lowest}. Ranked fix first by score, blockers, overdue dates,
        priority and ownership.
      </Text>
      <Text>{data.note}</Text>
      <Stack space="space.150">
        {data.rows.map((row) => (
          <Stack key={row.key} space="space.025">
            <Inline space="space.100" alignBlock="center">
              <Text>
                #{row.rank} {row.key} {row.summary}
              </Text>
              <Lozenge appearance={verdictAppearance(row.verdict)}>
                {row.score}/100 {row.verdict}
              </Lozenge>
            </Inline>
            <Text>
              {row.status}
              {row.assignee ? ` · ${row.assignee}` : ' · Unassigned'}
              {row.priority ? ` · ${row.priority}` : ' · No priority'}
              {row.dueDate ? ` · Due ${row.dueDate}${row.overdue ? ' (overdue)' : ''}` : ' · No due date'}
              {row.staleDays > 30 ? ` · Stale ${row.staleDays} days` : ''}
            </Text>
            {row.blockers.length ? <Text>Blocked by {row.blockers.join(', ')}</Text> : null}
            {row.missing.length ? <Text>Missing {row.missing.join(', ')}</Text> : null}
            {row.topRisk ? <Text>Risk: {row.topRisk}</Text> : null}
            {row.nextAction ? <Text>Next: {row.nextAction}</Text> : null}
          </Stack>
        ))}
      </Stack>
      <Button onClick={reload}>Recheck project</Button>
    </Stack>
  );
}

const App = () => {
  const context = useProductContext();
  const type = context?.extension?.type || '';
  const isProject = type.includes('projectPage') || (!context?.extension?.issue && Boolean(context?.extension?.project));
  return isProject ? <ProjectDashboard /> : <IssuePanel />;
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
