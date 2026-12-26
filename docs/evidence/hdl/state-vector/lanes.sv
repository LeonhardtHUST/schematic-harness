module pipe2(input logic clk, rst_n, en, input logic [4:5] d,
             output logic [2:1] first, output logic [6:7] last, output logic [9:8] mix);
  logic [2:1] a, da;
  logic [6:7] b, db;
  always_comb begin
    da = en ? d : a;
    db = en ? a : b;
  end
  assign first = a;
  assign last = b;
  assign mix = a ^ b;
  always_ff @(posedge clk or negedge rst_n) begin
    if (!rst_n) begin
      a <= 2'b01;
      b <= 2'b10;
    end else begin
      a <= da;
      b <= db;
    end
  end
endmodule
