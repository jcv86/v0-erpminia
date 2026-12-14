import { AwardEvidencePanel } from '@/components/procurement/award-evidence-panel';
import { AwardOutcomeLearning } from '@/components/procurement/award-outcome-learning';
import { OpenSupplyNeeds } from '@/components/procurement/open-supply-needs';
import { ProgressiveProcurementWorkflow } from '@/components/procurement/progressive-procurement-workflow';

export default function ProcurementWorkflowPage() {
  return <div className="space-y-6"><OpenSupplyNeeds /><ProgressiveProcurementWorkflow /><AwardEvidencePanel /><AwardOutcomeLearning /></div>;
}
