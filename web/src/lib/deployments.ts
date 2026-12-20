export interface TestnetDeploymentSummary {
  network: "testnet";
  deployedAt: string;
  vaultContractId: string;
  escrowContractId: string;
  usdcSacId: string;
  reflectorForexContract: string;
  demoDepositTxHash: string;
  demoClaimTxHash: string;
  demoEscrowIdLabel: string;
  demoEscrowInitTxHash: string;
  demoEscrowFundTxHash: string;
  demoEscrowApproveTxHash: string;
  demoEscrowReleaseTxHash: string;
  demoNoteCommitmentHex: string;
  demoNullifierHashHex: string;
  demoMerkleRootHex: string;
  demoRecipientPublicKey: string;
}

export const TESTNET_DEPLOYMENT: TestnetDeploymentSummary = {
  network: "testnet",
  deployedAt: "2026-12-20T18:21:43.937Z",
  vaultContractId: "CAV2Z23YC7VN6VTJYTLRBCS2DB3OOKYZZ6ZEL52FSD3RI5YJPXYUMENK",
  escrowContractId: "CCEF6TFC3FJ5PAPMNUQTYXO75UHMSG3EYQB2LHYVQZK5BREWWTL2URXL",
  usdcSacId: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  reflectorForexContract: "CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W",
  demoDepositTxHash: "32e713ed4ecdde5e29d08644d82152c0a74ccda58eabf7eebf04d715c229bbc7",
  demoClaimTxHash: "748f2f7960665d3f58a7e611e5b7340755f947d436d54c7ca916d71f0acf9d37",
  demoEscrowIdLabel: "veilcash-m2-escrow-1797790852915",
  demoEscrowInitTxHash: "52e94bc33084cdea71234be65cdfdf9fdb893a5bd2b9a424aebf85bc35d59ce7",
  demoEscrowFundTxHash: "765d472490eb81b8dec9ad65a1b0ea3fa5e929a025fcd5487751e4765e5af815",
  demoEscrowApproveTxHash: "e32ff59694a352d3c8f458468fb4b072cc8ddf055515b0a8c1bbc205f66ebe99",
  demoEscrowReleaseTxHash: "096eef76232612ebb47d55ec9f72d10a8719d4439b6d426a2c9700a7a28149ce",
  demoNoteCommitmentHex: "0700f3319a718d80403d6c5291bb0aaacb902d4ee1862dbfb505841b4cd6dffa",
  demoNullifierHashHex: "0a8585a94772a4c9522dd1b7d5941f7dbd45c407a0197a22313bba0c5fa02072",
  demoMerkleRootHex: "2b32de68a36dcb0529dc902dc36e4694455cbbcce41532659dedc808151fe67f",
  demoRecipientPublicKey: "GBRMOATMRUSXVPRTI4GLIOYQGUUXOYQLOPYUUDXEZ5KL4LM3UITKWW2B",
};
