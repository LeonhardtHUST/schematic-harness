module edge_capture #(parameter integer W = 3, parameter integer HI = W + 1)
  (input logic clk, rst_n, en,
   input logic [2:HI] data, output logic [W-1:0] q, output logic tag, changed, previous);
  logic [W+3:4] stage;
  always_ff @(posedge clk or negedge rst_n) begin
    if (!rst_n) begin
      q <= '0;
      stage <= '1;
      tag <= 1'b0;
      changed <= 1'b0;
      previous <= 1'b0;
    end else begin
      q <= en ? stage : q;
      stage <= en ? data : stage;
      tag <= en;
      changed <= tag ^ en;
      previous <= changed;
    end
  end
endmodule
