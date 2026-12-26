// Binary event model for the tested wiring only. N-package pin order,
// Texas Instruments SCLS094F, table on p.3 and Table 8-1 on p.11.
// Both control pins low, unknown power and timing violations are excluded.
module SN74HC74N(
  input wire clr1_n, d1, clk1, pre1_n, output reg q1, output wire q1_n,
  input wire gnd, output wire q2_n, output reg q2,
  input wire pre2_n, clk2, d2, clr2_n, vcc
);
  initial begin
    #1;
    if (gnd !== 1'b0 || vcc !== 1'b1) $fatal(1, "incorrect supply");
  end
  always @(posedge clk1 or negedge clr1_n or negedge pre1_n) begin
    if (!clr1_n && !pre1_n) $fatal(1, "both controls asserted on channel 1");
    if (!clr1_n) q1 <= 1'b0;
    else if (!pre1_n) q1 <= 1'b1;
    else q1 <= d1;
  end
  always @(posedge clk2 or negedge clr2_n or negedge pre2_n) begin
    if (!clr2_n && !pre2_n) $fatal(1, "both controls asserted on channel 2");
    if (!clr2_n) q2 <= 1'b0;
    else if (!pre2_n) q2 <= 1'b1;
    else q2 <= d2;
  end
  assign q1_n = ~q1;
  assign q2_n = ~q2;
endmodule
