module stage #(parameter integer N = 1)
  (input logic clk, rst_n, input logic [0:N-1] d, output logic [N-1:0] q);
  always_ff @(posedge clk or negedge rst_n) begin
    if (!rst_n) q <= '0;
    else q <= d ^ q;
  end
endmodule

module pipeline #(parameter integer W = 2)
  (input logic clk, rst_n, input logic [W-1:0] data, output logic [W-1:0] out);
  logic [W-1:0] mid;
  stage #(.N(W)) first (.clk(clk), .rst_n(rst_n), .d(data), .q(mid));
  stage #(.N(W)) second (.clk(clk), .rst_n(rst_n), .d(mid), .q(out));
endmodule
